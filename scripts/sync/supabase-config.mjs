// Reads values from supabase/config.jsonc so owner-side scripts apply the same settings to
// the hosted project that the local stack uses. No dependencies: a small JSONC reader.

/**
 * Turns JSONC into JSON: drops `//` and `/* *\/` comments and trailing commas, leaving
 * string contents (including `//` inside URLs) untouched.
 */
export function jsoncToJson(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      out += char;
      if (char === "\\") {
        out += text[i + 1] ?? "";
        i += 1;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
    } else if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
    } else {
      out += char;
    }
  }
  // Trailing commas: a comma followed only by whitespace and a closing bracket. Strings were
  // kept verbatim above, so skip over them here too.
  return out.replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (match, string, closing) =>
    string === undefined ? closing : string,
  );
}

/** `auth.email.template.magic_link.subject`, or undefined when absent or not a string. */
export function magicLinkSubject(jsoncText) {
  let config;
  try {
    config = JSON.parse(jsoncToJson(jsoncText));
  } catch {
    return undefined;
  }
  const subject = config?.auth?.email?.template?.magic_link?.subject;
  return typeof subject === "string" && subject.trim() !== "" ? subject : undefined;
}
