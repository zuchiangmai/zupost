import type { CityCreatorCredit } from "../contracts/composer.ts";
import { articleSubtitle } from "./city-bridge-parser.ts";

export function speakerNames(creator: readonly CityCreatorCredit[] = []): string[] {
  const names = new Map<string, string>();
  for (const person of creator) {
    const roles = [person.roleName, person.role].filter(Boolean);
    if (person.type === "Organization" || !roles.length ||
        !roles.every((role) => /^(?:speaker|presenter|lecturer|panelist|讲者|主讲|講者|主講)$/iu.test(role?.trim() ?? ""))) continue;
    const handle = person.handle?.trim().replace(/^@+/, "");
    const name = person.name?.trim() || (handle ? "@" + handle : "");
    if (!name || /^(?:did:|https?:|zuchiangmai$|zuzalu$)/i.test(name)) continue;
    names.set(person.did || name.toLowerCase(), name);
  }
  return [...new Set(names.values())];
}

const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();

export function recapOpening(input: {
  readonly title: string;
  readonly subtitle: string | undefined;
  readonly lead: string | undefined;
  readonly body: string;
  readonly creator: readonly CityCreatorCredit[] | undefined;
}) {
  const body = normalize(input.body);
  const lead = input.lead?.trim();
  const candidate = articleSubtitle(input.subtitle);
  const subtitle = candidate && normalize(candidate) !== normalize(input.title) &&
    !normalize(lead ?? "").includes(normalize(candidate)) && !body.includes(normalize(candidate)) ? candidate : "";
  const prose = normalize([subtitle, lead, body].join(" "));
  const missing = speakerNames(input.creator).filter((name) => {
    const escaped = normalize(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return /\p{Script=Han}/u.test(name) ? !prose.includes(normalize(name))
      : !new RegExp("(?<![\\p{L}\\p{N}])" + escaped + "(?![\\p{L}\\p{N}])", "u").test(prose);
  });
  const source = !missing.length ? "" : /\p{Script=Han}/u.test(input.title)
    ? "本文根据" + missing.join("、") + "的分享整理。"
    : "Based on remarks by " + new Intl.ListFormat("en").format(missing) + ".";
  return { subtitle, lead: lead && !body.includes(normalize(lead)) ? lead : "", source };
}
