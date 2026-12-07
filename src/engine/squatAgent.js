import { PoseLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import skillRules from '../skills/squat_standards.json';

let poseLandmarker = null;

export async function initPoseLandmarker() {
  if (poseLandmarker) return poseLandmarker;
  const vision = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
  );
  poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath:
        'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task',
      delegate: 'GPU',
    },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  return poseLandmarker;
}

function getSideLandmarks(landmarks) {
  const leftVis =
    (landmarks[23]?.visibility || 0) +
    (landmarks[25]?.visibility || 0) +
    (landmarks[27]?.visibility || 0);
  const rightVis =
    (landmarks[24]?.visibility || 0) +
    (landmarks[26]?.visibility || 0) +
    (landmarks[28]?.visibility || 0);

  const isLeft = leftVis >= rightVis;
  return {
    side: isLeft ? 'Left' : 'Right',
    ear: isLeft ? landmarks[7] : landmarks[8],
    shoulder: isLeft ? landmarks[11] : landmarks[12],
    hip: isLeft ? landmarks[23] : landmarks[24],
    knee: isLeft ? landmarks[25] : landmarks[26],
    ankle: isLeft ? landmarks[27] : landmarks[28],
    heel: isLeft ? landmarks[29] : landmarks[30],
    toe: isLeft ? landmarks[31] : landmarks[32],
  };
}

function calculateAngleFromHorizontal(p1, p2) {
  const dx = Math.abs(p2.x - p1.x);
  const dy = Math.abs(p2.y - p1.y);
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

export async function analyzeSquatVideo(videoElement, onProgress, activeSkill = skillRules) {
  const detector = await initPoseLandmarker();
  const duration = videoElement.duration;

  if (!duration || duration > 60) {
    throw new Error('Video must be between 1 and 60 seconds long.');
  }

  const fps = 15;
  const step = 1 / fps;
  const frames = [];

  videoElement.pause();

  for (let t = 0; t < duration; t += step) {
    videoElement.currentTime = t;
    await new Promise((resolve) => {
      const onSeeked = () => {
        videoElement.removeEventListener('seeked', onSeeked);
        resolve();
      };
      videoElement.addEventListener('seeked', onSeeked);
    });

    const timestampMs = Math.round(t * 1000);
    const result = detector.detectForVideo(videoElement, timestampMs);

    if (result.landmarks && result.landmarks.length > 0) {
      const lm = getSideLandmarks(result.landmarks[0]);
      const facingDir = lm.toe.x >= lm.heel.x ? 1 : -1;
      const estimatedBar = {
        x: lm.shoulder.x - facingDir * 0.015,
        y: lm.shoulder.y + 0.02,
        visibility: lm.shoulder.visibility,
        isEstimated: true,
      };
      const midfoot = {
        x: (lm.heel.x + lm.toe.x) / 2,
        y: (lm.heel.y + lm.toe.y) / 2,
        visibility: Math.min(lm.heel.visibility, lm.toe.visibility),
        isEstimated: true,
      };

      const backAngle = calculateAngleFromHorizontal(lm.hip, lm.shoulder);
      const neckAngle = calculateAngleFromHorizontal(lm.shoulder, lm.ear);

      frames.push({
        time: Number(t.toFixed(2)),
        detected: true,
        side: lm.side,
        landmarks: { ...lm, bar: estimatedBar, midfoot },
        metrics: {
          hipY: lm.hip.y,
          kneeY: lm.knee.y,
          depthDiff: lm.hip.y - lm.knee.y,
          backAngle: Number(backAngle.toFixed(1)),
          neckDiff: Number((neckAngle - backAngle).toFixed(1)),
          barX: estimatedBar.x,
          barY: estimatedBar.y,
          midfootX: midfoot.x,
          footLength: Math.max(Math.abs(lm.toe.x - lm.heel.x), 0.03),
          torsoLength: Math.max(Math.hypot(lm.shoulder.x - lm.hip.x, lm.shoulder.y - lm.hip.y), 0.1),
          minConfidence: Number(
            Math.min(
              lm.shoulder.visibility,
              lm.hip.visibility,
              lm.knee.visibility,
              lm.ankle.visibility
            ).toFixed(2)
          ),
        },
      });
    } else {
      frames.push({
        time: Number(t.toFixed(2)),
        detected: false,
      });
    }

    onProgress(Math.min(95, Math.round((t / duration) * 100)));
  }

  const validFrames = frames.filter((f) => f.detected);
  if (validFrames.length < 10) {
    throw new Error(
      'Unable to detect a lifter clearly. Ensure full body is visible from a clear side angle.'
    );
  }

  const hipYs = validFrames.map((f) => f.metrics.hipY);
  const minStandingHipY = Math.min(...hipYs);
  const maxSquatHipY = Math.max(...hipYs);
  const totalVerticalRange = maxSquatHipY - minStandingHipY;

  if (totalVerticalRange < 0.08) {
    throw new Error(
      'No squat movement detected. Vertical hip displacement was too small to identify a repetition.'
    );
  }

  const thresholdY = minStandingHipY + totalVerticalRange * 0.55;
  const reps = [];
  let inRep = false;
  let currentRepFrames = [];

  for (let i = 0; i < validFrames.length; i++) {
    const f = validFrames[i];
    if (f.metrics.hipY > minStandingHipY + totalVerticalRange * 0.2) {
      inRep = true;
      currentRepFrames.push(f);
    } else if (inRep) {
      if (currentRepFrames.length >= 6) {
        const bottomFrame = currentRepFrames.reduce((prev, curr) =>
          curr.metrics.hipY > prev.metrics.hipY ? curr : prev
        );
        if (bottomFrame.metrics.hipY >= thresholdY) {
          reps.push({
            repNumber: reps.length + 1,
            startTime: currentRepFrames[0].time,
            bottomTime: bottomFrame.time,
            endTime: currentRepFrames[currentRepFrames.length - 1].time,
            bottomFrame,
            frames: currentRepFrames,
          });
        }
      }
      inRep = false;
      currentRepFrames = [];
    }
  }

  if (inRep && currentRepFrames.length >= 6) {
    const bottomFrame = currentRepFrames.reduce((prev, curr) =>
      curr.metrics.hipY > prev.metrics.hipY ? curr : prev
    );
    if (bottomFrame.metrics.hipY >= thresholdY) {
      reps.push({
        repNumber: reps.length + 1,
        startTime: currentRepFrames[0].time,
        bottomTime: bottomFrame.time,
        endTime: currentRepFrames[currentRepFrames.length - 1].time,
        bottomFrame,
        frames: currentRepFrames,
      });
    }
  }

  if (reps.length === 0) {
    throw new Error('Could not isolate complete squat repetitions in this video.');
  }

  const assessedReps = reps.map((rep) => {
    const bf = rep.bottomFrame;
    const m = bf.metrics;
    const findings = [];

    // 1. Depth Assessment
    const c1 = activeSkill.criteria.find((c) => c.id === 'CRIT_01_DEPTH');
    if (bf.landmarks.hip.visibility < 0.65 || bf.landmarks.knee.visibility < 0.65) {
      findings.push({
        criterionId: c1.id,
        criterionName: c1.name,
        citation: c1.source_citation,
        status: 'cannot_assess',
        timestamp: bf.time,
        measurement: `Confidence: ${Math.min(bf.landmarks.hip.visibility, bf.landmarks.knee.visibility).toFixed(2)}`,
        explanation: 'Hip crease or patella landmark was occluded (e.g., by plates or rack) at bottom position.',
        feedback: 'Record from an unobstructed side angle where weight plates do not block the hip crease.',
      });
    } else {
      const depthRatio = m.depthDiff / m.torsoLength;
      const passedDepth = depthRatio > -0.02;
      findings.push({
        criterionId: c1.id,
        criterionName: c1.name,
        citation: c1.source_citation,
        status: passedDepth ? 'meets_standard' : 'does_not_meet_standard',
        timestamp: bf.time,
        measurement: `Hip-to-Knee vertical offset: ${(depthRatio * 100).toFixed(1)}% torso length (${passedDepth ? 'Below parallel' : 'Above parallel'})`,
        explanation: passedDepth
          ? 'Hip crease dropped below the top of the patella at the bottom turnaround.'
          : 'Hip crease remained above the top of the patella at the lowest point of descent.',
        feedback: passedDepth ? c1.actionable_feedback_pass : c1.actionable_feedback_fail,
      });
    }

    // 2. Vertical Bar Path Over Midfoot
    const c2 = activeSkill.criteria.find((c) => c.id === 'CRIT_02_BAR_PATH');
    const barXs = rep.frames.map((f) => f.metrics.barX);
    const horizontalExcursion = Math.max(...barXs) - Math.min(...barXs);
    const excursionRatio = horizontalExcursion / m.footLength;
    const midfootOffset = Math.abs(m.barX - m.midfootX) / m.footLength;

    if (bf.landmarks.heel.visibility < 0.55 || bf.landmarks.toe.visibility < 0.55) {
      findings.push({
        criterionId: c2.id,
        criterionName: c2.name,
        citation: c2.source_citation,
        status: 'cannot_assess',
        timestamp: bf.time,
        measurement: 'Foot landmarks partially occluded',
        explanation: 'Heel or toe landmarks were not clearly visible to verify midfoot vertical alignment.',
        feedback: 'Ensure feet and floor contact are fully visible inside the camera frame.',
      });
    } else {
      const passedBar = excursionRatio <= 0.35 && midfootOffset <= 0.45;
      findings.push({
        criterionId: c2.id,
        criterionName: c2.name,
        citation: c2.source_citation,
        status: passedBar ? 'meets_standard' : 'does_not_meet_standard',
        timestamp: bf.time,
        measurement: `Horizontal drift: ${(excursionRatio * 100).toFixed(0)}% of foot length (estimated from shoulder anchor)`,
        explanation: passedBar
          ? 'Estimated bar path tracked vertically with minimal horizontal deviation over the midfoot.'
          : 'Bar path drifted horizontally away from the vertical midfoot balance line.',
        feedback: passedBar ? c2.actionable_feedback_pass : c2.actionable_feedback_fail,
      });
    }

    // 3. Back Angle ~45 Degrees
    const c3 = activeSkill.criteria.find((c) => c.id === 'CRIT_03_BACK_ANGLE');
    if (m.minConfidence < 0.6) {
      findings.push({
        criterionId: c3.id,
        criterionName: c3.name,
        citation: c3.source_citation,
        status: 'cannot_assess',
        timestamp: bf.time,
        measurement: 'Low torso landmark confidence',
        explanation: 'Shoulder or hip landmarks were too uncertain to measure back angle accurately.',
        feedback: 'Ensure clear side lighting and unobstructed view of the torso.',
      });
    } else {
      const passedAngle = m.backAngle >= 35 && m.backAngle <= 58;
      let failMsg = c3.actionable_feedback_fail_vertical;
      if (m.backAngle < 35) failMsg = c3.actionable_feedback_fail_horizontal;
      findings.push({
        criterionId: c3.id,
        criterionName: c3.name,
        citation: c3.source_citation,
        status: passedAngle ? 'meets_standard' : 'does_not_meet_standard',
        timestamp: bf.time,
        measurement: `Bottom back angle: ${m.backAngle}° from horizontal (Target: ~45°, range 35°–58°)`,
        explanation: passedAngle
          ? 'Torso angle achieved a balanced ~45° inclination, loading the hamstrings while keeping the bar over midfoot.'
          : m.backAngle > 58
          ? 'Torso remained overly vertical (>58°), reducing hamstring recruitment.'
          : 'Torso pitched too far horizontally (<35°), risking forward collapse.',
        feedback: passedAngle ? c3.actionable_feedback_pass : failMsg,
      });
    }

    // 4. Hip Drive Initiation
    const c4 = activeSkill.criteria.find((c) => c.id === 'CRIT_04_HIP_DRIVE');
    const bottomIdx = rep.frames.findIndex((f) => f.time === bf.time);
    const earlyAscentFrame = rep.frames[Math.min(rep.frames.length - 1, bottomIdx + 3)];
    const angleShift = earlyAscentFrame
      ? Number((earlyAscentFrame.metrics.backAngle - m.backAngle).toFixed(1))
      : 0;
    const passedHipDrive = Math.abs(angleShift) <= 8.5;
    findings.push({
      criterionId: c4.id,
      criterionName: c4.name,
      citation: c4.source_citation,
      status: passedHipDrive ? 'meets_standard' : 'does_not_meet_standard',
      timestamp: earlyAscentFrame ? earlyAscentFrame.time : bf.time,
      measurement: `Initial ascent back-angle change: ${angleShift > 0 ? '+' : ''}${angleShift}°`,
      explanation: passedHipDrive
        ? 'Hips and chest rose together out of the bottom without premature chest lift or hip shoot.'
        : angleShift > 8.5
        ? 'Chest lifted prematurely out of the bottom, making the torso overly vertical and killing hip drive.'
        : 'Hips rose faster than the chest, causing the torso to pitch forward during ascent.',
      feedback: passedHipDrive ? c4.actionable_feedback_pass : c4.actionable_feedback_fail,
    });

    // 5. Eye Gaze / Cervical Spine
    const c5 = activeSkill.criteria.find((c) => c.id === 'CRIT_05_EYE_GAZE');
    if (bf.landmarks.ear.visibility < 0.55) {
      findings.push({
        criterionId: c5.id,
        criterionName: c5.name,
        citation: c5.source_citation,
        status: 'cannot_assess',
        timestamp: bf.time,
        measurement: 'Head/ear landmark obscured',
        explanation: 'Ear landmark was hidden behind arms or barbell plates at bottom depth.',
        feedback: 'Keep head/neck visible or verify manually that gaze stays fixed on the floor 4–5 feet ahead.',
      });
    } else {
      const passedGaze = m.neckDiff <= 18;
      findings.push({
        criterionId: c5.id,
        criterionName: c5.name,
        citation: c5.source_citation,
        status: passedGaze ? 'meets_standard' : 'does_not_meet_standard',
        timestamp: bf.time,
        measurement: `Cervical extension offset: ${m.neckDiff}° relative to torso plane`,
        explanation: passedGaze
          ? 'Neck remained neutral in line with the torso, indicating a downward floor gaze.'
          : 'Head tilted upward relative to the inclined torso, indicating upward gaze/neck extension.',
        feedback: passedGaze ? c5.actionable_feedback_pass : c5.actionable_feedback_fail,
      });
    }

    // 6. Explicitly Unassessable 2D Criteria
    const c6 = activeSkill.criteria.find((c) => c.id === 'CRIT_06_STANCE_AND_KNEE_OUT');
    findings.push({
      criterionId: c6.id,
      criterionName: c6.name,
      citation: c6.source_citation,
      status: 'cannot_assess',
      timestamp: bf.time,
      measurement: 'N/A (Out-of-plane metric)',
      explanation: c6.evaluation_logic.cannot_assess,
      feedback: c6.actionable_feedback_unassessable,
    });

    return {
      ...rep,
      findings,
    };
  });

  onProgress(100);
  return {
    fps,
    duration,
    frames,
    reps: assessedReps,
    skillUsed: activeSkill,
  };
}
