// Supabase OTP (magic-link) sign-in email for MangaVerse.
//
// This is the source of truth: `scripts/email/build-otp-template.mjs` renders it to
// `supabase/templates/magic_link.html`, which `supabase/config.jsonc` points at and the
// hosted-dashboard flow pastes in.
//
// Email constraints this file obeys on purpose:
//   - inline styles only for everything critical (layout, spacing, colours), with the
//     one embedded `@media (prefers-color-scheme: dark)` block below overriding colours;
//   - table layout, 600px maximum width, no flex/grid, no external assets, fonts or scripts;
//   - the Supabase placeholder `{{ .Token }}` is emitted verbatim.
//
// Brand colours mirror the design tokens in `packages/design-system/src/styles/globals.css`
// (`:root`/`.light` and `.dark`). Keep them in sync when the tokens move.
import type { CSSProperties } from 'react';

export const OTP_TOKEN_PLACEHOLDER = '{{ .Token }}';

const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO_STACK = "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace";

/** Longest-lived code the Supabase auth config allows; keep in step with `otp_expiry`. */
const VALID_MINUTES = 10;

const LIGHT = {
  page: '#f7f5f2',
  card: '#ffffff',
  ink: '#141210',
  muted: '#5c5651',
  border: '#e3ddd4',
  codeSurface: '#f7f5f2',
  primary: '#ff5a3c',
} as const;

const DARK_MODE_CSS = `
@media (prefers-color-scheme: dark) {
  .mv-page { background-color: #0c0b0a !important; }
  .mv-card { background-color: #141210 !important; border-color: #2a2724 !important; }
  .mv-ink { color: #f5f2eb !important; }
  .mv-muted { color: #c1bbb7 !important; }
  .mv-code {
    background-color: #1c1917 !important;
    border-color: #2a2724 !important;
    color: #f5f2eb !important;
  }
  .mv-accent { color: #ff7a5c !important; }
  .mv-divider { border-color: #2a2724 !important; }
}
`.trim();

const bodyStyle: CSSProperties = {
  margin: 0,
  padding: 0,
  width: '100%',
  backgroundColor: LIGHT.page,
  color: LIGHT.ink,
  fontFamily: FONT_STACK,
  WebkitTextSizeAdjust: '100%',
  textSizeAdjust: '100%',
};

const pageCellStyle: CSSProperties = {
  padding: '40px 16px 32px',
  backgroundColor: LIGHT.page,
  textAlign: 'center',
};

const cardTableStyle: CSSProperties = {
  width: '100%',
  maxWidth: '600px',
  margin: '0 auto',
  borderCollapse: 'collapse',
  backgroundColor: LIGHT.card,
  border: `1px solid ${LIGHT.border}`,
  borderRadius: '16px',
  overflow: 'hidden',
};

const accentBarStyle: CSSProperties = {
  height: '4px',
  backgroundColor: LIGHT.primary,
  fontSize: '1px',
  lineHeight: '1px',
};

const cardCellStyle: CSSProperties = {
  padding: '36px 36px 32px',
  textAlign: 'left',
};

const wordmarkStyle: CSSProperties = {
  margin: '0 0 26px',
  fontSize: '20px',
  lineHeight: '1.2',
  fontWeight: 700,
  letterSpacing: '-0.02em',
  color: LIGHT.ink,
};

const headingStyle: CSSProperties = {
  margin: 0,
  fontSize: '26px',
  lineHeight: '1.25',
  fontWeight: 700,
  letterSpacing: '-0.01em',
  color: LIGHT.ink,
};

const leadStyle: CSSProperties = {
  margin: '10px 0 0',
  fontSize: '15px',
  lineHeight: '1.6',
  color: LIGHT.muted,
};

const codeTableStyle: CSSProperties = {
  margin: '26px auto 6px',
  borderCollapse: 'separate',
};

const codeCellStyle: CSSProperties = {
  padding: '18px 26px 18px 34px',
  border: `1px solid ${LIGHT.border}`,
  borderRadius: '12px',
  backgroundColor: LIGHT.codeSurface,
  color: LIGHT.ink,
  fontFamily: MONO_STACK,
  fontSize: '34px',
  lineHeight: '1.1',
  fontWeight: 700,
  letterSpacing: '0.24em',
  whiteSpace: 'nowrap',
};

const noteStyle: CSSProperties = {
  margin: '0 0 0',
  fontSize: '13px',
  lineHeight: '1.6',
  color: LIGHT.muted,
};

const dividerStyle: CSSProperties = {
  margin: '28px 0 20px',
  border: 0,
  borderTop: `1px solid ${LIGHT.border}`,
};

const footerStyle: CSSProperties = {
  margin: '24px auto 0',
  maxWidth: '600px',
  padding: '0 16px',
  fontSize: '12px',
  lineHeight: '1.6',
  color: LIGHT.muted,
};

export default function OtpEmail() {
  return (
    <html lang="en" dir="ltr" className="mv-page" style={{ backgroundColor: LIGHT.page }}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <title>Your MangaVerse sign-in code</title>
        <style dangerouslySetInnerHTML={{ __html: DARK_MODE_CSS }} />
      </head>
      <body className="mv-page" style={bodyStyle}>
        <table
          role="presentation"
          width="100%"
          cellPadding={0}
          cellSpacing={0}
          border={0}
          style={{ borderCollapse: 'collapse' }}
        >
          <tbody>
            <tr>
              <td align="center" className="mv-page" style={pageCellStyle}>
                <table
                  role="presentation"
                  width="600"
                  cellPadding={0}
                  cellSpacing={0}
                  border={0}
                  className="mv-card"
                  style={cardTableStyle}
                >
                  <tbody>
                    <tr>
                      <td style={accentBarStyle}>&nbsp;</td>
                    </tr>
                    <tr>
                      <td style={cardCellStyle}>
                        <p className="mv-ink" style={wordmarkStyle}>
                          Manga
                          <span className="mv-accent" style={{ color: LIGHT.primary }}>
                            Verse
                          </span>
                        </p>
                        <h1 className="mv-ink" style={headingStyle}>
                          Your sign-in code
                        </h1>
                        <p className="mv-muted" style={leadStyle}>
                          Enter this code in MangaVerse to finish signing in.
                        </p>
                        <table
                          role="presentation"
                          align="center"
                          cellPadding={0}
                          cellSpacing={0}
                          border={0}
                          style={codeTableStyle}
                        >
                          <tbody>
                            <tr>
                              <td className="mv-code" style={codeCellStyle}>
                                {OTP_TOKEN_PLACEHOLDER}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                        <p className="mv-muted" style={{ ...noteStyle, textAlign: 'center' }}>
                          This code works for {VALID_MINUTES} minutes and can be used once.
                        </p>
                        <hr className="mv-divider" style={dividerStyle} />
                        <p className="mv-muted" style={noteStyle}>
                          Didn’t request this code? You can safely ignore this email — nothing
                          changes on your account.
                        </p>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <p className="mv-muted" style={footerStyle}>
                  MangaVerse · This message finishes a sign-in you started. If that wasn’t you, no
                  action is needed.
                </p>
              </td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>
  );
}
