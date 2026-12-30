export interface VehicleConfig {
  chassis: {
    halfWidth: number;
    halfHeight: number;
    halfLength: number;
    mass: number;
  };
  wheels: {
    radius: number;
    positions: ReadonlyArray<readonly [number, number, number]>;
    suspensionRestLength: number;
    maxSuspensionTravel: number;
    suspensionStiffness: number;
    suspensionCompression: number;
    suspensionRelaxation: number;
    maxSuspensionForce: number;
    sideFrictionStiffness: number;
  };
  grip: {
    front: number;
    rear: number;
    handbrakeRear: number;
    driftRear: number;
    driftThrottleBoost: number;
    handbrakeRecoverRate: number;
  };
  engine: {
    maxForce: number;
    topSpeed: number;
    reverseForce: number;
    reverseTopSpeed: number;
    frontTorqueBias: number;
    rearTorqueBias: number;
  };
  brake: {
    force: number;
    frontBias: number;
    handbrake: number;
  };
  steering: {
    maxAngle: number;
    highSpeedAngle: number;
    fullEffectSpeed: number;
    response: number;
    returnResponse: number;
    handbrakeBoost: number;
  };
  aero: {
    drag: number;
    downforce: number;
  };
  assist: {
    angularDamping: number;
    groundedRollDamping: number;
    airRollDamping: number;
    uprightTorque: number;
    slideStartSlip: number;
    slideFullSlip: number;
  };
  drift: {
    minSpeed: number;
    minSlipAngle: number;
    nitroFillPerSecond: number;
    nitroMaxSlipBonus: number;
    yawAssistRate: number;
    yawAssistResponse: number;
    yawAssistRefSpeed: number;
    handbrakeKick: number;
  };
  nitro: {
    force: number;
    drainPerSecond: number;
    minToActivate: number;
  };
  gear: {
    idleRpm: number;
    maxRpm: number;
    topSpeedsKmh: readonly number[];
  };
  surface: {
    gripResponseTime: number;
    rollingDecel: number;
    rollingRefSpeed: number;
  };
}

export const VEHICLE_CONFIG: VehicleConfig = {
  chassis: {
    halfWidth: 0.92,
    halfHeight: 0.3,
    halfLength: 2.05,
    mass: 1150,
  },
  wheels: {
    radius: 0.36,
    positions: [
      [-0.84, -0.12, 1.32],
      [0.84, -0.12, 1.32],
      [-0.84, -0.12, -1.32],
      [0.84, -0.12, -1.32],
    ],
    suspensionRestLength: 0.3,
    maxSuspensionTravel: 0.22,
    suspensionStiffness: 42,
    suspensionCompression: 0.55,
    suspensionRelaxation: 0.9,
    maxSuspensionForce: 14000,
    sideFrictionStiffness: 1.0,
  },
  grip: {
    front: 2.5,
    rear: 2.3,
    handbrakeRear: 0.66,
    driftRear: 1.05,
    handbrakeRecoverRate: 6,
    driftThrottleBoost: 1.25,
  },
  engine: {
    maxForce: 9500,
    topSpeed: 82,
    reverseForce: 4200,
    reverseTopSpeed: 13,
    frontTorqueBias: 0.35,
    rearTorqueBias: 0.65,
  },
  brake: {
    force: 17000,
    frontBias: 0.62,
    handbrake: 350,
  },
  steering: {
    maxAngle: 0.56,
    highSpeedAngle: 0.115,
    fullEffectSpeed: 52,
    response: 5.2,
    returnResponse: 7.5,
    handbrakeBoost: 1.18,
  },
  aero: {
    drag: 0.32,
    downforce: 1.1,
  },
  assist: {
    angularDamping: 0.35,
    groundedRollDamping: 0.8,
    airRollDamping: 0.1,
    uprightTorque: 900,
    slideStartSlip: 0.22,
    slideFullSlip: 0.7,
  },
  drift: {
    minSpeed: 9,
    minSlipAngle: 0.18,
    nitroFillPerSecond: 0.42,
    nitroMaxSlipBonus: 1.6,
    yawAssistRate: 1.15,
    yawAssistResponse: 7,
    yawAssistRefSpeed: 26,
    handbrakeKick: 1.15,
  },
  nitro: {
    force: 5200,
    drainPerSecond: 0.34,
    minToActivate: 0.05,
  },
  gear: {
    idleRpm: 0.14,
    maxRpm: 1.0,
    topSpeedsKmh: [52, 92, 132, 170, 210, 245],
  },
  surface: {
    gripResponseTime: 0.1,
    rollingDecel: 0.6,
    rollingRefSpeed: 30,
  },
};
