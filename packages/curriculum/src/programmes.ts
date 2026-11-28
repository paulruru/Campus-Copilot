export type ProgrammeKey = "rai" | "ibec" | "dmcc";

export type ProgrammeDefinition = {
  key: ProgrammeKey;
  name: string;
  aliases: string[];
};

export const SUPPORTED_PROGRAMMES: ProgrammeDefinition[] = [
  {
    key: "rai",
    name: "Robotics and Artificial Intelligence",
    aliases: ["Robotics & Artificial Intelligence", "Robotics and Artificial Intelligence", "Robotics and AI", "Robotics AI", "Robotics", "RAI", "робототехника", "робототехника и искусственный интеллект"],
  },
  {
    key: "ibec",
    name: "International Business and Economics",
    aliases: ["International Business and Economics", "International Business", "IBEC", "международный бизнес и экономика"],
  },
  {
    key: "dmcc",
    name: "Digital Media, Culture, and Communication",
    aliases: ["Digital Media, Culture, and Communication", "Digital Media Culture Communication", "DMCC", "DMC²", "DMC2", "цифровые медиа"],
  },
];

export function normalizeProgrammeText(value: string): string {
  return value.toLocaleLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function recognizeProgramme(value: string): ProgrammeDefinition | undefined {
  const normalized = normalizeProgrammeText(value);
  if (!normalized) return undefined;
  const matches = SUPPORTED_PROGRAMMES.filter((programme) => programme.aliases.some((alias) => {
    const candidate = normalizeProgrammeText(alias);
    return normalized === candidate || ` ${normalized} `.includes(` ${candidate} `);
  }));
  return matches.length === 1 ? matches[0] : undefined;
}
