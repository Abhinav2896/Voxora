const name = "Voxora";

export const BRAND = {
  name,
  fullName: `${name} Voice Agent`,
  assistantName: `${name} Voice Assistant`,
  description: "AI-powered voice assistance and intelligent service operations.",
  logo: "/voxora.svg",
  storageKey: `${name.toLowerCase()}-demo-v1`,
} as const;
