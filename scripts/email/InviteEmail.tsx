// The invite link email. `scripts/email/build-email-templates.mjs` renders it into
// `supabase/functions/_shared/invite-email.ts`, and the `accounts` Edge Function fills in the
// two placeholders. It names nobody and loads nothing.
import type { CSSProperties } from 'react';

import {
  EmailLayout,
  LIGHT,
  dividerStyle,
  headingStyle,
  leadStyle,
  noteStyle,
} from './EmailLayout';

const LINK = '{{ .Link }}';
const EXPIRES = '{{ .Expires }}';

export const subject = 'You are invited to MangaVerse';

export const text = `You are invited to MangaVerse.

Open this link to come in:
${LINK}

It works once and expires on ${EXPIRES}. Don't forward it: whoever opens it first gets in.

Not expecting this? You can safely ignore this email.
`;

const buttonTableStyle: CSSProperties = {
  margin: '26px auto 14px',
  borderCollapse: 'separate',
};

// Dark ink on the brand colour: white would miss the contrast minimum.
const buttonCellStyle: CSSProperties = {
  borderRadius: '12px',
  backgroundColor: LIGHT.primary,
};

const buttonLinkStyle: CSSProperties = {
  display: 'inline-block',
  padding: '15px 34px',
  color: LIGHT.ink,
  fontSize: '17px',
  lineHeight: '1.2',
  fontWeight: 700,
  textDecoration: 'none',
};

export default function InviteEmail() {
  return (
    <EmailLayout
      title={subject}
      footer="MangaVerse · You got this because someone invited this address."
    >
      <h1 className="mv-ink" style={headingStyle}>
        {subject}
      </h1>
      <p className="mv-muted" style={leadStyle}>
        Your place is ready. Open the link to come in; there is nothing to sign up for.
      </p>
      <table
        role="presentation"
        align="center"
        cellPadding={0}
        cellSpacing={0}
        border={0}
        style={buttonTableStyle}
      >
        <tbody>
          <tr>
            <td style={buttonCellStyle}>
              <a href={LINK} style={buttonLinkStyle}>
                Come in
              </a>
            </td>
          </tr>
        </tbody>
      </table>
      <p className="mv-muted" style={{ ...noteStyle, textAlign: 'center' }}>
        It works once and expires on {EXPIRES}.
      </p>
      <hr className="mv-divider" style={dividerStyle} />
      <p className="mv-muted" style={noteStyle}>
        Don’t forward this email: whoever opens the link first gets in. Not expecting it? You can
        safely ignore it.
      </p>
    </EmailLayout>
  );
}
