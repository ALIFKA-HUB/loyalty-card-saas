export type SetupStepNumber = 1 | 2 | 3 | 4;

export function normalizeSetupStep(rawStep: string): SetupStepNumber | null {
  switch (rawStep.toLowerCase()) {
    case "1":
    case "outlets":
    case "outlet":
      return 1;
    case "2":
    case "rules":
    case "aturan":
      return 2;
    case "3":
    case "rewards":
    case "hadiah":
      return 3;
    case "4":
    case "card":
    case "kartu":
      return 4;
    default:
      return null;
  }
}
