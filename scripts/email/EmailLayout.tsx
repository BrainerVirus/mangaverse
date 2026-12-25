// The frame every MangaVerse email shares: page, card, wordmark and footer.
//
// Email constraints:
//   - inline styles only for everything critical (layout, spacing, colours), with the
//     one embedded `@media (prefers-color-scheme: dark)` block below overriding colours;
//   - table layout, 600px maximum width, no flex/grid, no external assets, fonts or scripts.
//
// Brand colours mirror the design tokens in `packages/design-system/src/styles/globals.css`
// (`:root`/`.light` and `.dark`). Keep them in sync when the tokens move.
import type { CSSProperties, ReactNode } from 'react';

const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const LIGHT = {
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

export const headingStyle: CSSProperties = {
  margin: 0,
  fontSize: '26px',
  lineHeight: '1.25',
  fontWeight: 700,
  letterSpacing: '-0.01em',
  color: LIGHT.ink,
};

export const leadStyle: CSSProperties = {
  margin: '10px 0 0',
  fontSize: '15px',
  lineHeight: '1.6',
  color: LIGHT.muted,
};

export const noteStyle: CSSProperties = {
  margin: '0 0 0',
  fontSize: '13px',
  lineHeight: '1.6',
  color: LIGHT.muted,
};

export const dividerStyle: CSSProperties = {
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

export function EmailLayout({
  title,
  footer,
  children,
}: {
  readonly title: string;
  readonly footer: string;
  readonly children: ReactNode;
}) {
  return (
    <html lang="en" dir="ltr" className="mv-page" style={{ backgroundColor: LIGHT.page }}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <title>{title}</title>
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
                        {children}
                      </td>
                    </tr>
                  </tbody>
                </table>
                <p className="mv-muted" style={footerStyle}>
                  {footer}
                </p>
              </td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>
  );
}
