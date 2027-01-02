import { N, type LegalDoc } from './legal.types'

/** Terms of Service: the words of the document, rendered by LegalPage. */
export const terms: LegalDoc = {
  key: 'terms',
  noun: 'agreement',
  lead: ['The agreement between you and us when you use ', N, ' to hand work on your repositories to agents.'],
  short: [
    ['You own your code, and you own what the agents write for you.'],
    ['Agents can make mistakes. Nothing reaches your repository until you open the pull request, and what you merge is your decision.'],
    ["You can use the models included in your plan or bring your own keys. Your use of each model is also covered by its provider's terms."],
    ['Paid plans renew until you cancel. You can cancel at any time, effective at the end of the billing period.'],
    ['Use the service lawfully and within our ', { to: '/acceptable-use', t: ['Acceptable Use Policy'] }, '.'],
  ],
  sections: [
    {
      id: 'agreement',
      title: 'About these terms',
      blocks: [
        {
          p: [
            'These Terms of Service ("terms") are an agreement between you and ',
            N,
            ' ("we", "us", "our") for your use of our websites, apps, agents, cloud workspaces and related services (together, the "service").',
          ],
        },
        {
          p: [
            'If you use the service on behalf of a company or other organization, you confirm that you have authority to accept these terms for it, and "you" means that organization. If your organization has signed a separate agreement with us, such as an order form or enterprise agreement, that agreement takes precedence where it conflicts with these terms.',
          ],
        },
        {
          p: [
            'These terms include our ',
            { to: '/acceptable-use', t: ['Acceptable Use Policy'] },
            '. Our ',
            { to: '/privacy', t: ['Privacy Policy'] },
            ' and ',
            { to: '/cookies', t: ['Cookie Policy'] },
            ' explain how we handle personal data. Business customers can also rely on our ',
            { to: '/dpa', t: ['Data Processing Agreement'] },
            '.',
          ],
        },
      ],
    },
    {
      id: 'account',
      title: 'Your account',
      blocks: [
        {
          p: [
            'You need an account to use most of the service. You must give accurate information, keep your sign-in details secure, and tell us promptly if you believe someone has accessed your account without permission.',
          ],
        },
        {
          p: [
            'You must be at least 16 years old, and old enough to enter a binding contract where you live. You are responsible for everything that happens under your account, including actions taken by members of your organization and by agents you start.',
          ],
        },
        {
          p: [
            "Organization administrators can manage members, repositories, model keys and settings for their organization. If you join an organization's workspace, its administrators can see the tasks you create there.",
          ],
        },
      ],
    },
    {
      id: 'service',
      title: 'What the service does',
      blocks: [
        {
          p: [
            'The service lets you describe a task and hand it to a team of software agents. For each task, we create a private, isolated cloud workspace containing a copy of the repository branch you choose. Agents plan, write, test and review changes inside that workspace. When the work is ready, you can review a summary and a diff, and choose whether to open a pull request.',
          ],
        },
        {
          p: [
            'The workspace can reach the public internet, for example to install packages, and does not contain your GitHub tokens or model keys. It contains the environment secrets you choose to give agents. Calls to model providers and to GitHub are made by our control plane on your behalf, as described on our ',
            { to: '/security', t: ['security page'] },
            '.',
          ],
        },
        {
          p: [
            'We may change, add or remove features over time. If we remove a feature you rely on as part of a paid plan, we will give you reasonable notice where we can.',
          ],
        },
      ],
    },
    {
      id: 'your-code',
      title: 'Your code and content',
      blocks: [
        {
          p: [
            'You keep all rights in the code, repositories, prompts, files and other material you provide to the service ("your content"). We do not claim ownership of your content.',
          ],
        },
        {
          p: [
            'You give us a limited, worldwide licence to host, copy, process and transmit your content only as needed to provide, secure and support the service for you, including sending it to the model providers you choose. This licence ends when your content is deleted from our systems, as described in our ',
            { to: '/privacy', hash: 'retention', t: ['Privacy Policy'] },
            '.',
          ],
        },
        { p: [{ b: ['We do not use your content to train any machine learning model'] }, ', and we do not allow our subprocessors to do so.'] },
        {
          p: [
            'You confirm that you have the rights and permissions needed to give us access to the repositories and content you connect, including under any licences, employment terms or agreements with third parties that apply to that code.',
          ],
        },
      ],
    },
    {
      id: 'output',
      title: 'Agent output and your review',
      blocks: [
        {
          p: [
            'As between you and us, you own the code, text and other output the agents produce for you ("output"), to the extent the law allows. We assign to you any rights we may have in output.',
          ],
        },
        {
          p: [
            'Agents can be wrong. Output may contain bugs, security issues, or code that is similar to code written by others. You are responsible for reviewing output before you use it, and for deciding whether to open a pull request and whether to merge it. The service is designed so that nothing is written to your repository until you open a pull request yourself.',
          ],
        },
        {
          p: [
            'Because model output is generated, other users may receive similar output for similar requests. Output that is similar or identical for other users is not your output.',
          ],
        },
      ],
    },
    {
      id: 'models',
      title: 'Model providers and your keys',
      blocks: [
        {
          p: [
            'You can use the models included in your plan, up to its monthly allowance, or add your own API keys for providers you choose. When you use your own key, your use is also governed by your agreement with that provider, including its pricing, usage policies and data terms.',
          ],
        },
        {
          p: [
            "Usage under your own key is billed to you by the provider. The included models may change, and we will not charge you beyond your plan for using them. We are not responsible for a provider's availability, output, pricing or practices. You can remove a key at any time in your settings, which stops all further use of it by the service.",
          ],
        },
        { p: ['We store your keys encrypted and use them only to make requests that you or your agents initiate.'] },
      ],
    },
    {
      id: 'third-party',
      title: 'GitHub and other services',
      blocks: [
        {
          p: [
            "You connect repositories by installing our GitHub App on the accounts and repositories you choose. Your use of GitHub remains subject to GitHub's own terms. You can change which repositories the app can access, or uninstall it, at any time from your GitHub settings.",
          ],
        },
        {
          p: [
            'The service may link to or work with other third-party services. We are not responsible for those services, and your use of them is at your own discretion.',
          ],
        },
      ],
    },
    {
      id: 'use',
      title: 'Acceptable use',
      blocks: [
        {
          p: [
            'You must use the service lawfully and in line with our ',
            { to: '/acceptable-use', t: ['Acceptable Use Policy'] },
            '. In particular, you must not try to break out of a workspace, interfere with the service or other users, or use the service to build or spread malicious software.',
          ],
        },
        {
          p: [
            'If you believe you have found a security vulnerability, please follow our ',
            { to: '/security', hash: 'disclosure', t: ['responsible disclosure policy'] },
            '. Research done in good faith under that policy is not a breach of these terms.',
          ],
        },
      ],
    },
    {
      id: 'payment',
      title: 'Plans, payment and taxes',
      blocks: [
        {
          p: [
            'Some parts of the service are free and some require a paid plan. Prices and plan limits are shown on our ',
            { to: '/pricing', t: ['pricing page'] },
            ' or in your order form.',
          ],
        },
        {
          p: [
            'Paid plans are billed in advance, monthly or yearly, and renew automatically for the same period until cancelled. Payments are taken by PayPal. A coupon lowers the price for the time it states; after that the plan renews at the normal price unless you cancel. You can cancel at any time in your settings. Cancellation takes effect at the end of the current billing period, and you keep access until then.',
          ],
        },
        {
          p: [
            'Use of our own models is paid with credits. Each request takes the credits its model costs us, and a plan brings a set number every month, or once for a trial. Credits a paid plan leaves unused stay for one more month. Credits you buy can be used for 12 months. When credits run out, tasks wait until there are more; we never charge you afterwards for use. Credits have no cash value and can’t be passed to another account.',
          ],
        },
        {
          p: [
            'We may change our prices. We will tell you at least 30 days before a price change affects you, and the new price applies from your next renewal. If you do not agree, you can cancel before the renewal.',
          ],
        },
        {
          p: [
            'Fees do not include taxes. You are responsible for applicable taxes, other than taxes on our income. Except where these terms or the law say otherwise, fees are not refundable. Where your local law gives you a right to a refund or to withdraw from a purchase, nothing in these terms limits that right.',
          ],
        },
        { p: ['If a payment fails, we may limit paid features until it is resolved. We will tell you before we do.'] },
      ],
    },
    {
      id: 'trials',
      title: 'Free plans and trials',
      blocks: [
        {
          p: [
            'Free plans and trials are provided as they are, may have usage limits, and may be changed or ended at any time. If a trial converts to a paid plan, we will tell you before you are charged and how to cancel.',
          ],
        },
      ],
    },
    {
      id: 'confidentiality',
      title: 'Confidentiality',
      blocks: [
        {
          p: [
            "Each of us may receive non-public information from the other. Each of us will use the other's confidential information only for the purposes of these terms, protect it with at least reasonable care, and share it only with people who need it and are bound by similar duties. This does not apply to information that is public, already known, independently developed, or lawfully received from someone else. Either of us may disclose confidential information when the law requires, after giving notice where allowed.",
          ],
        },
        { p: ['Your content is your confidential information.'] },
      ],
    },
    {
      id: 'security',
      title: 'Security and data protection',
      blocks: [
        {
          p: [
            'We use technical and organizational measures designed to protect your content, including isolated workspaces that cannot reach our internal network or each other, encryption in transit and at rest, and strict internal access controls. Details are on our ',
            { to: '/security', t: ['security page'] },
            '.',
          ],
        },
        {
          p: [
            'Where we process personal data on your behalf, our ',
            { to: '/dpa', t: ['Data Processing Agreement'] },
            ' applies and forms part of these terms.',
          ],
        },
      ],
    },
    {
      id: 'termination',
      title: 'Suspension and termination',
      blocks: [
        { p: ['You can stop using the service and close your account at any time.'] },
        {
          p: [
            'We may suspend or end your access if you materially breach these terms, if your use creates a security risk or could harm the service or others, if we are required to by law, or if a paid account remains unpaid after notice. Where reasonable, we will tell you first and give you a chance to fix the problem.',
          ],
        },
        {
          p: [
            'When your account closes, your right to use the service ends. You can export your task history before closing. We delete your content as described in our ',
            { to: '/privacy', hash: 'retention', t: ['Privacy Policy'] },
            '. Sections that by their nature should continue, such as ownership, confidentiality, disclaimers and limits on liability, continue after termination.',
          ],
        },
      ],
    },
    {
      id: 'changes',
      title: 'Changes to these terms',
      blocks: [
        {
          p: [
            'We may update these terms from time to time. If a change is material, we will tell you by email or in the app at least 30 days before it takes effect. If you keep using the service after that date, the updated terms apply. If you do not agree, you can close your account before then. The date at the top of this page shows when these terms last changed.',
          ],
        },
      ],
    },
    {
      id: 'disclaimers',
      title: 'Disclaimers',
      blocks: [
        {
          p: [
            'We work hard to make the service reliable and useful. However, to the extent the law allows, the service and all output are provided "as is" and "as available", without warranties of any kind, whether express or implied, including warranties of merchantability, fitness for a particular purpose, non-infringement and accuracy. We do not promise that the service will be uninterrupted or error-free, or that output will be correct or secure.',
          ],
        },
        { p: ['Some jurisdictions do not allow certain warranties to be excluded. In those places, these exclusions apply only as far as the law allows.'] },
      ],
    },
    {
      id: 'liability',
      title: 'Limitation of liability',
      blocks: [
        {
          p: [
            'To the extent the law allows, neither of us is liable to the other for indirect, incidental, special, consequential or punitive damages, or for lost profits, revenue, data or goodwill, arising out of these terms or the service, even if advised of the possibility.',
          ],
        },
        {
          p: [
            "To the extent the law allows, each party's total liability arising out of these terms or the service is limited to the greater of (a) the amounts you paid us for the service in the 12 months before the event giving rise to the claim, or (b) USD 100.",
          ],
        },
        {
          p: [
            "These limits do not apply to your payment obligations, to either party's breach of confidentiality, to a party's indemnity obligations, or to liability that cannot be limited by law, such as for fraud or for death or personal injury caused by negligence.",
          ],
        },
      ],
    },
    {
      id: 'indemnity',
      title: 'Indemnity',
      blocks: [
        {
          p: [
            'If a third party brings a claim against us arising from your content, from your use of the service in breach of these terms or the law, or from code you choose to merge or deploy, you will defend us against that claim and pay resulting damages and reasonable costs, provided we promptly tell you about the claim, let you control the defence, and cooperate reasonably.',
          ],
        },
      ],
    },
    {
      id: 'law',
      title: 'Governing law and disputes',
      blocks: [
        {
          p: [
            'These terms are governed by the laws of the jurisdiction in which our contracting entity is registered, as stated in your order form or invoice, without regard to conflict of law rules. The courts of that jurisdiction have exclusive jurisdiction over disputes, except that either party may seek urgent relief in any competent court.',
          ],
        },
        {
          p: [
            'If you are a consumer, you keep the protection of the mandatory laws of the country where you live, and you may bring proceedings in your local courts.',
          ],
        },
        {
          p: [
            'Before starting formal proceedings, please contact us so we can try to resolve the issue informally. Most concerns can be settled quickly that way.',
          ],
        },
      ],
    },
    {
      id: 'general',
      title: 'General',
      blocks: [
        {
          p: [
            'These terms, together with the documents they refer to, are the whole agreement between us about the service. If any part is found unenforceable, the rest stays in effect. If we do not enforce a right straight away, we have not given it up.',
          ],
        },
        {
          p: [
            'You may not transfer these terms without our written consent. We may transfer them as part of a merger, acquisition or sale of assets, with notice to you. Neither party is responsible for delays caused by events beyond its reasonable control.',
          ],
        },
        { p: ['We may send you notices by email or in the app. You can send notices to us through our ', { to: '/contact', t: ['contact page'] }, '.'] },
      ],
    },
    {
      id: 'contact',
      title: 'Contact',
      blocks: [
        {
          p: [
            'If you have questions about these terms, please reach us through our ',
            { to: '/contact', hash: 'support', t: ['contact page'] },
            '. A person will reply.',
          ],
        },
      ],
    },
  ],
}
