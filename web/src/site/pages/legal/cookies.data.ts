import type { LegalDoc } from './legal.types'

/** Cookie Policy: the words of the document, rendered by LegalPage. */
export const cookies: LegalDoc = {
  key: 'cookies',
  noun: 'policy',
  lead: ['The few cookies we use, what each one does, and how to change your choices right here on this page.'],
  short: [
    ['We use essential cookies to keep you signed in and protect your account.'],
    ['Preference and analytics cookies are optional. Analytics is off until you turn it on.'],
    ["We don't use advertising cookies, and we don't let ad networks track you on our sites."],
    ['You can change your choices at any time, below or in your settings.'],
  ],
  sections: [
    {
      id: 'what',
      title: 'What cookies are',
      blocks: [
        {
          p: [
            'Cookies are small text files a website stores in your browser. They let the site remember things between pages and visits, such as whether you are signed in. Similar technologies, such as local storage, work in much the same way. In this policy, "cookies" covers all of them.',
          ],
        },
      ],
    },
    {
      id: 'how',
      title: 'How we use them',
      blocks: [
        { p: ['We group our cookies by what they do:'] },
        {
          ul: [
            [{ b: ['Essential'] }, ": needed for the site and app to work, such as signing in and protecting forms. These can't be turned off."],
            [{ b: ['Preferences'] }, ': remember choices like light or dark theme and your last-used repository. Optional.'],
            [
              { b: ['Analytics'] },
              ': help us understand, in aggregate, which pages and features are used, so we can improve them. Optional, and off until you agree.',
            ],
          ],
        },
      ],
    },
    {
      id: 'list',
      title: 'The cookies we use',
      blocks: [
        {
          table: {
            head: ['Name', 'Type', 'What it does', 'Lasts'],
            rows: [
              [[{ code: '__Host-lovecode_access_token' }], ['Essential'], ['Keeps you signed in securely (a copy is kept in local storage for the app)'], ['Until you sign out, or 30 days']],
              [[{ code: 'lovecode_gh_link' }], ['Essential'], ['Connects your GitHub account safely while you sign in or install the app'], ['30 minutes']],
              [[{ code: 'lovecode_google_state' }], ['Essential'], ['Protects signing in with Google'], ['10 minutes']],
              [[{ code: 'lc-cookie-consent' }], ['Essential'], ['Remembers your cookie choices (local storage)'], ['Until you change them']],
              [[{ code: 'lc-theme' }], ['Preferences'], ['Remembers your theme, effort choice and agent routes (local storage)'], ['Until you sign out or turn preferences off']],
            ],
          },
        },
        { p: ['We set all of these cookies ourselves. We do not use third-party advertising or social media cookies.'] },
      ],
    },
    {
      id: 'storage',
      title: 'Local storage in the app',
      blocks: [
        {
          p: [
            "The app also keeps a few things in your browser's local storage so it feels fast: unsent drafts of task messages, panel sizes, and which tasks you have already seen. This data stays on your device. Signing out clears it.",
          ],
        },
      ],
    },
    {
      id: 'choices',
      title: 'Your choices',
      blocks: [
        { p: ['Change your choices here at any time. They apply to this browser.'] },
        { cookiePrefs: true },
        { p: ["You can also block or delete cookies in your browser settings. If you block essential cookies, you won't be able to sign in."] },
        { p: ['Where your browser sends a Global Privacy Control signal, we treat it as a choice to turn analytics off.'] },
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [{ p: ['If we add a new cookie or change what one does, we will update this page and, where needed, ask for your consent again.'] }],
    },
    {
      id: 'contact',
      title: 'Contact',
      blocks: [
        {
          p: [
            'Questions about cookies? Reach us through our ',
            { to: '/contact', hash: 'support', t: ['contact page'] },
            ', or read our ',
            { to: '/privacy', t: ['Privacy Policy'] },
            '.',
          ],
        },
      ],
    },
  ],
}
