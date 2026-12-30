import type { Locale } from '@sevenbowls/shared';

/**
 * Mail templates (Notes/sevenbowls-plan.md §2.5, Slice 5). A mail is written
 * once as a list of blocks and rendered twice: as plain text and as simple
 * HTML. Every mail goes out as `multipart/alternative` with both parts
 * (operating note 8, §2.14) — the text part is what spam filters, screen
 * readers and plain-text clients see, so it is never an afterthought.
 *
 * Every piece of text is escaped when the HTML is built; a template cannot
 * hand over markup, only blocks.
 */

/** One part of a mail body. */
export type MailBlock =
  | { kind: 'paragraph'; text: string }
  /** A link shown as a button; in the text part the URL on a line of its own. */
  | { kind: 'link'; label: string; href: string }
  /** Something to type in, such as a sign-in code. */
  | { kind: 'code'; text: string };

/** A mail ready to be rendered. */
export interface MailContent {
  subject: string;
  blocks: MailBlock[];
}

/** What the transport gets. */
export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

/**
 * The link to a page of the instance, built from PUBLIC_URL and nothing else
 * — never from the request's Host header, which a client chooses (operating
 * note 3, §2.14).
 */
export function mailLink(publicUrl: string, path: string): string {
  if (!path.startsWith('/')) throw new Error(`A mail link path must start with /: ${path}`);
  return `${publicUrl}${path}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The plain-text part: blocks separated by a blank line. */
function renderText(content: MailContent): string {
  return `${content.blocks
    .map((block) => {
      switch (block.kind) {
        case 'paragraph':
          return block.text;
        case 'link':
          return `${block.label}:\n${block.href}`;
        case 'code':
          return `    ${block.text}`;
      }
    })
    .join('\n\n')}\n`;
}

/**
 * The HTML part: inline styles only, since mail clients drop style sheets;
 * the colours are the paprika theme's (apps/web tokens.css), light only.
 */
function renderHtml(content: MailContent, locale: Locale): string {
  const body = content.blocks
    .map((block) => {
      switch (block.kind) {
        case 'paragraph':
          return `<p style="margin:0 0 16px">${escapeHtml(block.text)}</p>`;
        case 'link':
          return `<p style="margin:24px 0"><a href="${escapeHtml(block.href)}" style="display:inline-block;padding:12px 20px;background:#9c2b1d;color:#ffffff;border-radius:8px;text-decoration:none;font-weight:bold">${escapeHtml(block.label)}</a></p>`;
        case 'code':
          return `<p style="margin:16px 0;font-size:28px;letter-spacing:6px;font-family:monospace">${escapeHtml(block.text)}</p>`;
      }
    })
    .join('\n');
  return `<!DOCTYPE html>
<html lang="${locale}">
<head><meta charset="utf-8"><title>${escapeHtml(content.subject)}</title></head>
<body style="margin:0;padding:24px;background:#f4e9da;color:#2a1a15;font-family:sans-serif;font-size:16px;line-height:1.5">
<div style="max-width:560px;margin:0 auto">
${body}
</div>
</body>
</html>
`;
}

/** Both parts of a mail. */
export function renderMail(content: MailContent, locale: Locale): RenderedMail {
  return { subject: content.subject, text: renderText(content), html: renderHtml(content, locale) };
}

/** The test mail from the settings page. */
export function testMail(locale: Locale, fields: { name: string; publicUrl: string }): MailContent {
  const { name, publicUrl } = fields;
  const de = locale === 'de';
  const blocks: MailBlock[] = [
    { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
    {
      kind: 'paragraph',
      text: de
        ? 'diese Testmail kommt von deiner Sevenbowls-Instanz: Der Mail-Versand funktioniert.'
        : 'this test mail comes from your Sevenbowls instance: sending mail works.',
    },
  ];
  blocks.push({
    kind: 'link',
    label: de ? 'Sevenbowls öffnen' : 'Open Sevenbowls',
    href: mailLink(publicUrl, '/'),
  });
  return { subject: de ? 'Sevenbowls: Testmail' : 'Sevenbowls: test mail', blocks };
}

/**
 * The invitation of another server admin (Slice 7). It leads straight to
 * registering a passkey: admins never sign in by mail (§2.5.1).
 */
export function adminInvitationMail(
  locale: Locale,
  fields: { name: string; inviterName: string; link: string; validHours: number },
): MailContent {
  const { name, inviterName, link, validHours } = fields;
  const de = locale === 'de';
  return {
    subject: de
      ? 'Sevenbowls: Einladung als Server-Admin'
      : 'Sevenbowls: invitation as server admin',
    blocks: [
      { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
      {
        kind: 'paragraph',
        text: de
          ? `${inviterName} lädt dich ein, diese Sevenbowls-Instanz als Server-Admin mitzuverwalten. Über den Link legst du einen Passkey an; mit ihm meldest du dich künftig an.`
          : `${inviterName} invites you to help run this Sevenbowls instance as a server admin. The link lets you create a passkey, which is how you will sign in from then on.`,
      },
      { kind: 'link', label: de ? 'Passkey anlegen' : 'Create your passkey', href: link },
      {
        kind: 'paragraph',
        text: de
          ? `Der Link gilt ${String(validHours)} Stunden und nur einmal. Wenn du mit dieser Einladung nichts anfangen kannst, ignoriere diese Mail einfach.`
          : `The link is valid for ${String(validHours)} hours and works once. If this invitation means nothing to you, simply ignore this mail.`,
      },
    ],
  };
}

/**
 * The invitation to a family (Slice 6: its first family admin; Slice 9: its
 * members). The link carries the token in the fragment, so it never reaches a
 * server or proxy log.
 */
export function invitationMail(
  locale: Locale,
  fields: {
    name: string;
    familyName: string;
    link: string;
    validDays: number;
    /** Set when a family admin invites (Slice 9); the server admin's invitation names nobody. */
    inviterName?: string;
  },
): MailContent {
  const { name, familyName, link, validDays, inviterName } = fields;
  const de = locale === 'de';
  const invitedBy =
    inviterName === undefined
      ? null
      : de
        ? `${inviterName} lädt dich ein, bei „${familyName}“ auf Sevenbowls mitzumachen — Gerichte, Wochenplan und Einkaufsliste eurer Familie.`
        : `${inviterName} invites you to join “${familyName}” on Sevenbowls — your family's dishes, week plan and shopping list.`;
  return {
    subject: de
      ? `Sevenbowls: Einladung zu „${familyName}“`
      : `Sevenbowls: invitation to “${familyName}”`,
    blocks: [
      { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
      {
        kind: 'paragraph',
        text:
          invitedBy ??
          (de
            ? `du bist eingeladen, „${familyName}“ auf Sevenbowls zu verwalten — Gerichte, Wochenplan und Einkaufsliste eurer Familie.`
            : `you are invited to look after “${familyName}” on Sevenbowls — your family's dishes, week plan and shopping list.`),
      },
      { kind: 'link', label: de ? 'Einladung annehmen' : 'Accept the invitation', href: link },
      {
        kind: 'paragraph',
        text: de
          ? `Der Link gilt ${String(validDays)} Tage und nur einmal. Wenn du mit dieser Einladung nichts anfangen kannst, ignoriere diese Mail einfach.`
          : `The link is valid for ${String(validDays)} days and works once. If this invitation means nothing to you, simply ignore this mail.`,
      },
    ],
  };
}

/**
 * A sign-in code for a family member (Slice 8): the code to type on the page
 * that asked for it, and a link that signs in whichever browser opens it.
 */
export function loginCodeMail(
  locale: Locale,
  fields: { name: string; familyName: string; code: string; link: string; validMinutes: number },
): MailContent {
  const { name, familyName, code, link, validMinutes } = fields;
  const de = locale === 'de';
  return {
    subject: de ? `Sevenbowls: dein Anmelde-Code ${code}` : `Sevenbowls: your sign-in code ${code}`,
    blocks: [
      { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
      {
        kind: 'paragraph',
        text: de
          ? `mit diesem Code meldest du dich bei „${familyName}“ an:`
          : `use this code to sign in to “${familyName}”:`,
      },
      { kind: 'code', text: code },
      {
        kind: 'paragraph',
        text: de
          ? 'Oder melde dich direkt über diesen Link an:'
          : 'Or sign in straight away with this link:',
      },
      { kind: 'link', label: de ? 'Anmelden' : 'Sign in', href: link },
      {
        kind: 'paragraph',
        text: de
          ? `Code und Link gelten ${String(validMinutes)} Minuten und nur einmal. Wenn du keinen Code angefordert hast, ignoriere diese Mail einfach; ohne den Code kommt niemand in dein Konto.`
          : `The code and the link are valid for ${String(validMinutes)} minutes and work once. If you did not ask for a code, simply ignore this mail; nobody gets into your account without it.`,
      },
    ],
  };
}

/**
 * The confirmation of a self-registration (Slice 10): the code to type on
 * the registration page, and a link that confirms in whichever browser opens
 * it. Until then no family exists.
 */
export function registrationCodeMail(
  locale: Locale,
  fields: { name: string; familyName: string; code: string; link: string; validMinutes: number },
): MailContent {
  const { name, familyName, code, link, validMinutes } = fields;
  const de = locale === 'de';
  return {
    subject: de
      ? `Sevenbowls: dein Bestätigungscode ${code}`
      : `Sevenbowls: your confirmation code ${code}`,
    blocks: [
      { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
      {
        kind: 'paragraph',
        text: de
          ? `mit diesem Code bestätigst du deine Adresse und legst „${familyName}“ auf Sevenbowls an:`
          : `use this code to confirm your address and create “${familyName}” on Sevenbowls:`,
      },
      { kind: 'code', text: code },
      {
        kind: 'paragraph',
        text: de
          ? 'Oder bestätige direkt über diesen Link:'
          : 'Or confirm straight away with this link:',
      },
      { kind: 'link', label: de ? 'Familie anlegen' : 'Create the family', href: link },
      {
        kind: 'paragraph',
        text: de
          ? `Code und Link gelten ${String(validMinutes)} Minuten und nur einmal. Wenn du dich nicht registriert hast, ignoriere diese Mail einfach; ohne Bestätigung wird nichts angelegt.`
          : `The code and the link are valid for ${String(validMinutes)} minutes and work once. If you did not register, simply ignore this mail; nothing is created without the confirmation.`,
      },
    ],
  };
}

/**
 * The note to every active server admin that a family registered itself
 * (Slice 10): its name and slug, and the way into the admin area — nothing
 * about the person beyond what the admin's family page shows anyway.
 */
export function registrationNoticeMail(
  locale: Locale,
  fields: { name: string; familyName: string; slug: string; link: string },
): MailContent {
  const { name, familyName, slug, link } = fields;
  const de = locale === 'de';
  return {
    subject: de
      ? `Sevenbowls: neue Familie „${familyName}“ registriert`
      : `Sevenbowls: new family “${familyName}” registered`,
    blocks: [
      { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
      {
        kind: 'paragraph',
        text: de
          ? `auf deiner Instanz hat sich die Familie „${familyName}“ (Kennung ${slug}) selbst registriert.`
          : `the family “${familyName}” (slug ${slug}) has registered itself on your instance.`,
      },
      { kind: 'link', label: de ? 'Familie ansehen' : 'View the family', href: link },
      {
        kind: 'paragraph',
        text: de
          ? 'Selbstregistrierung und Tagesgrenze stellst du in den Systemeinstellungen ein.'
          : 'Self-registration and its daily limit are in the system settings.',
      },
    ],
  };
}

/**
 * The note to a family admin that the server admin set or shortened the
 * longest retention of the trash (Slice 37), and from when it applies: before
 * that day, the family can still restore what it wants to keep.
 */
export function trashMaxNoticeMail(
  locale: Locale,
  fields: { name: string; familyName: string; days: number; from: Date; link: string },
): MailContent {
  const { name, familyName, days, link } = fields;
  const de = locale === 'de';
  const from = new Intl.DateTimeFormat(de ? 'de-DE' : 'en-GB', {
    dateStyle: 'long',
    timeZone: 'Europe/Berlin',
  }).format(fields.from);
  return {
    subject: de
      ? 'Sevenbowls: der Papierkorb wird künftig geleert'
      : 'Sevenbowls: the trash will be emptied from now on',
    blocks: [
      { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
      {
        kind: 'paragraph',
        text: de
          ? `der Betreiber dieser Instanz hat festgelegt, dass Gelöschtes höchstens ${String(days)} Tage im Papierkorb bleibt. Für „${familyName}“ gilt das ab dem ${from}: Was dann länger als ${String(days)} Tage im Papierkorb liegt, wird endgültig gelöscht.`
          : `the operator of this instance has set that deleted things stay in the trash for at most ${String(days)} days. For “${familyName}” this applies from ${from}: whatever has been in the trash longer than ${String(days)} days by then is deleted for good.`,
      },
      {
        kind: 'paragraph',
        text: de
          ? 'Wollt ihr etwas behalten, stellt es bis dahin aus dem Papierkorb wieder her. Eine kürzere Frist könnt ihr in den Familieneinstellungen wählen.'
          : 'If you want to keep something, restore it from the trash before then. You can choose a shorter retention in the family settings.',
      },
      { kind: 'link', label: de ? 'Zum Papierkorb' : 'To the trash', href: link },
    ],
  };
}

function longDate(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
    dateStyle: 'long',
    timeZone: 'Europe/Berlin',
  }).format(at);
}

/**
 * The announcement of a version of the terms of use to a family admin
 * (Slice 39), with the version as PDF attached where there is one in a
 * language: from when it applies, the changes in short, how to agree or
 * object and what an objection means (§8 of the template). The first version
 * introduces terms where there were none.
 */
export function termsNoticeMail(
  locale: Locale,
  fields: {
    name: string;
    familyName: string;
    version: number;
    effectiveAt: Date;
    /** Whether it applies from the moment it was published (only the first may). */
    immediate: boolean;
    summary: string;
    attached: boolean;
    termsLink: string;
    decideLink: string;
  },
): MailContent {
  const { name, familyName, version, summary, attached, termsLink, decideLink } = fields;
  const de = locale === 'de';
  const first = version === 1;
  const from = longDate(locale, fields.effectiveAt);
  const n = String(version);
  const blocks: MailBlock[] = [
    { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
  ];
  if (first) {
    blocks.push({
      kind: 'paragraph',
      text: fields.immediate
        ? de
          ? `der Betreiber dieser Instanz hat Nutzungsbedingungen für Sevenbowls eingeführt. Sie gelten ab sofort, auch für „${familyName}“, sobald du ihnen zustimmst.`
          : `the operator of this instance has introduced terms of use for Sevenbowls. They apply from now on, for “${familyName}” as soon as you agree to them.`
        : de
          ? `der Betreiber dieser Instanz führt Nutzungsbedingungen für Sevenbowls ein. Sie gelten ab dem ${from}, für „${familyName}“, sobald du ihnen zustimmst.`
          : `the operator of this instance is introducing terms of use for Sevenbowls. They apply from ${from}, for “${familyName}” as soon as you agree to them.`,
    });
  } else {
    blocks.push({
      kind: 'paragraph',
      text: de
        ? `der Betreiber dieser Instanz ändert die Nutzungsbedingungen. Die neue Fassung ${n} gilt ab dem ${from}. Bis dahin gilt für „${familyName}“ die bisherige Fassung.`
        : `the operator of this instance is changing the terms of use. The new version ${n} applies from ${from}. Until then the current version stays in force for “${familyName}”.`,
    });
  }
  if (summary.trim()) {
    blocks.push({
      kind: 'paragraph',
      text: de
        ? `Die Änderungen in Kürze: ${summary.trim()}`
        : `The changes in short: ${summary.trim()}`,
    });
  }
  blocks.push({
    kind: 'paragraph',
    text: attached
      ? de
        ? `Die Fassung ${n} liegt dieser Mail als PDF bei.`
        : `Version ${n} is attached to this mail as a PDF.`
      : de
        ? `Die Fassung ${n} findest du über den Link unten.`
        : `You find version ${n} through the link below.`,
  });
  blocks.push({
    kind: 'paragraph',
    text: first
      ? de
        ? 'Als Familien-Admin stimmst du ihnen für deine Familie zu oder widersprichst ihnen: in den Familieneinstellungen oder bei deiner nächsten Anmeldung. Widersprichst du, können beide Seiten die Nutzung beenden. Eure Daten könnt ihr jederzeit exportieren.'
        : 'As family admin you agree to them for your family or object to them: in the family settings or when you next sign in. If you object, either side may end the use. You can export your data at any time.'
      : de
        ? `Als Familien-Admin kannst du der neuen Fassung für deine Familie zustimmen oder widersprechen: vorab in den Familieneinstellungen, spätestens bei deiner ersten Anmeldung ab dem ${from}. Ohne Zustimmung gilt die neue Fassung für eure Familie nicht. Widersprichst du, können beide Seiten die Nutzung beenden. Bis dahin gilt die bisherige Fassung weiter, und eure Daten könnt ihr jederzeit exportieren.`
        : `As family admin you can agree to the new version for your family or object to it: ahead in the family settings, at the latest when you first sign in from ${from}. Without your agreement the new version does not apply to your family. If you object, either side may end the use. Until then the current version stays in force, and you can export your data at any time.`,
  });
  blocks.push({
    kind: 'link',
    label: de ? 'Zustimmen oder widersprechen' : 'Agree or object',
    href: decideLink,
  });
  blocks.push({
    kind: 'link',
    label: de ? 'Nutzungsbedingungen lesen' : 'Read the terms of use',
    href: termsLink,
  });
  return {
    subject: first
      ? de
        ? 'Sevenbowls: es gibt jetzt Nutzungsbedingungen'
        : 'Sevenbowls: there are terms of use now'
      : de
        ? `Sevenbowls: neue Nutzungsbedingungen ab dem ${from}`
        : `Sevenbowls: new terms of use from ${from}`,
    blocks,
  };
}

/**
 * The note to every active server admin that a family objected to a version
 * of the terms of use (Slice 39). The family stays usable; ending the use is
 * the operator's deliberate step (§7 of the template).
 */
export function termsObjectionMail(
  locale: Locale,
  fields: {
    name: string;
    adminName: string;
    familyName: string;
    slug: string;
    version: number;
    link: string;
  },
): MailContent {
  const { name, adminName, familyName, slug, link } = fields;
  const de = locale === 'de';
  const n = String(fields.version);
  return {
    subject: de
      ? `Sevenbowls: „${familyName}“ widerspricht den Nutzungsbedingungen`
      : `Sevenbowls: “${familyName}” objects to the terms of use`,
    blocks: [
      { kind: 'paragraph', text: de ? `Hallo ${name},` : `Hello ${name},` },
      {
        kind: 'paragraph',
        text: de
          ? `${adminName} hat für die Familie „${familyName}“ (Kennung ${slug}) der Fassung ${n} der Nutzungsbedingungen widersprochen.`
          : `${adminName} has objected to version ${n} of the terms of use for the family “${familyName}” (slug ${slug}).`,
      },
      {
        kind: 'paragraph',
        text: de
          ? 'Die Familie kann Sevenbowls weiter nutzen. Willst du die Nutzung beenden, kündige sie mit der Frist aus deinen Nutzungsbedingungen, damit die Familie ihre Daten exportieren kann, und lösche sie danach im Admin-Bereich.'
          : 'The family can go on using Sevenbowls. If you want to end the use, give notice with the period of your terms of use, so the family can export its data, and delete it in the admin area afterwards.',
      },
      { kind: 'link', label: de ? 'Familie ansehen' : 'View the family', href: link },
    ],
  };
}
