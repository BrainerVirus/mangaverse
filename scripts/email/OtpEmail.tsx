// Supabase OTP (magic-link) sign-in email for MangaVerse.
//
// This is the source of truth: `scripts/email/build-email-templates.mjs` renders it to
// `supabase/templates/magic_link.html`, which `supabase/config.jsonc` points at and the
// hosted-dashboard flow pastes in. The Supabase placeholder `{{ .Token }}` is emitted verbatim.
import type { CSSProperties } from 'react';

import {
  EmailLayout,
  LIGHT,
  dividerStyle,
  headingStyle,
  leadStyle,
  noteStyle,
} from './EmailLayout';

export const OTP_TOKEN_PLACEHOLDER = '{{ .Token }}';

const MONO_STACK = "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace";

/** Longest-lived code the Supabase auth config allows; keep in step with `otp_expiry`. */
const VALID_MINUTES = 10;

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

export default function OtpEmail() {
  return (
    <EmailLayout
      title="Your MangaVerse sign-in code"
      footer="MangaVerse · This message finishes a sign-in you started. If that wasn’t you, no action is needed."
    >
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
        Didn’t request this code? You can safely ignore this email — nothing changes on your
        account.
      </p>
    </EmailLayout>
  );
}
