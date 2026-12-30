import { N, type LegalDoc } from './legal.types'

/** Data Processing Agreement: the words of the document, rendered by LegalPage. */
export const dpa: LegalDoc = {
  key: 'dpa',
  noun: 'agreement',
  lead: ['How we process personal data on behalf of business customers, in line with the GDPR, the UK GDPR and similar laws.'],
  short: [
    ['You are the controller of personal data in your repositories and tasks. We process it only on your instructions.'],
    ['We protect it with isolated workspaces, encryption and strict access controls, described in Annex 2.'],
    ['We tell you 30 days before adding a new subprocessor, and you can object.'],
    ['We notify you of a personal data breach without undue delay, and within 48 hours of confirming it.'],
    ['Transfers outside the EEA and UK are covered by the Standard Contractual Clauses.'],
  ],
  sections: [
    {
      id: 'scope',
      title: 'Scope and parties',
      blocks: [
        {
          p: [
            'This Data Processing Agreement ("DPA") forms part of the agreement between ',
            N,
            ' ("processor", "we") and the business customer that accepts it ("customer", "you") for the service (the "agreement"). It applies where we process personal data on your behalf in providing the service.',
          ],
        },
        {
          p: [
            'If this DPA conflicts with the agreement, this DPA takes precedence on matters of data protection. If the Standard Contractual Clauses apply and conflict with this DPA, the Standard Contractual Clauses take precedence.',
          ],
        },
      ],
    },
    {
      id: 'definitions',
      title: 'Definitions',
      blocks: [
        {
          p: [
            'Terms such as "controller", "processor", "personal data", "processing", "data subject" and "personal data breach" have the meanings given in the GDPR. In addition:',
          ],
        },
        {
          ul: [
            [
              { b: ['Data protection laws'] },
              ' means the GDPR, the UK GDPR and Data Protection Act 2018, the Swiss Federal Act on Data Protection, and US state privacy laws, as each applies to the processing.',
            ],
            [
              { b: ['Customer personal data'] },
              ' means personal data contained in your content, including repositories, task instructions and output, that we process on your behalf.',
            ],
            [{ b: ['Subprocessor'] }, ' means a third party we engage to process customer personal data.'],
            [
              { b: ['Standard Contractual Clauses'] },
              ' or ',
              { b: ['SCCs'] },
              ' means the clauses approved by the European Commission in Decision 2021/914, and, for the UK, the International Data Transfer Addendum.',
            ],
          ],
        },
      ],
    },
    {
      id: 'roles',
      title: 'Roles and instructions',
      blocks: [
        { p: ['You are the controller, or a processor acting for another controller, of customer personal data. We are your processor, or subprocessor.'] },
        {
          p: [
            'We process customer personal data only on your documented instructions. The agreement, this DPA and your use and configuration of the service are your complete instructions. We will tell you if we believe an instruction breaks data protection laws.',
          ],
        },
        {
          p: [
            'You are responsible for having a lawful basis for the processing and for the accuracy of customer personal data. Where possible, avoid placing personal data in repositories you connect unless a task needs it.',
          ],
        },
        {
          p: [
            'Under US state privacy laws, we act as your service provider or contractor. We will not sell or share customer personal data, or use it outside our direct business relationship with you.',
          ],
        },
      ],
    },
    {
      id: 'people',
      title: 'Our personnel',
      blocks: [
        {
          p: [
            'We make sure that everyone authorized to process customer personal data is bound by confidentiality, is trained on data protection, and has access only as their role needs. By default, our personnel cannot read your task content unless you share a task with support.',
          ],
        },
      ],
    },
    {
      id: 'security',
      title: 'Security',
      blocks: [
        {
          p: [
            'We implement and maintain the technical and organizational measures described in Annex 2. We may update these measures as technology and threats change, provided we never materially reduce the overall level of protection.',
          ],
        },
      ],
    },
    {
      id: 'subprocessors',
      title: 'Subprocessors',
      blocks: [
        {
          p: [
            'You give us general authorization to engage subprocessors. The current list is in Annex 3 and available in full on request through our ',
            { to: '/security', hash: 'policies', t: ['trust center'] },
            '.',
          ],
        },
        {
          p: [
            "We will tell you at least 30 days before we add or replace a subprocessor. You may object on reasonable data protection grounds within that period. If we can't reasonably address your objection, you may end the affected part of the service and receive a refund of prepaid fees for the remaining term.",
          ],
        },
        {
          p: [
            'We impose data protection terms on each subprocessor that are at least as protective as this DPA, and we remain responsible for their performance.',
          ],
        },
        { p: ['Model providers you configure with your own keys are engaged by you, under your agreement with them. They are not our subprocessors. The providers behind the models included in your plan are.'] },
      ],
    },
    {
      id: 'requests',
      title: 'Data subject requests',
      blocks: [
        {
          p: [
            'Taking into account the nature of the processing, we will help you respond to requests from data subjects exercising their rights, mainly through features of the service that let you find, export and delete data. If we receive a request directly, we will pass it to you and will not respond except to confirm it was forwarded, unless the law requires otherwise.',
          ],
        },
      ],
    },
    {
      id: 'breach',
      title: 'Personal data breaches',
      blocks: [
        {
          p: [
            'We will notify you of a personal data breach affecting customer personal data without undue delay, and in any case within 48 hours after confirming it.',
          ],
        },
        {
          p: [
            'Our notice will describe, as far as known, the nature of the breach, the categories and approximate number of data subjects and records concerned, the likely consequences, and the measures taken or proposed. We will update you as we learn more, and take reasonable steps to contain and remedy the breach.',
          ],
        },
        { p: ['Our notification is not an admission of fault.'] },
      ],
    },
    {
      id: 'dpia',
      title: 'Assessments and consultations',
      blocks: [
        {
          p: [
            'We will give you reasonable help with data protection impact assessments and prior consultations with supervisory authorities, where they relate to our processing and you cannot get the information elsewhere, such as from our ',
            { to: '/security', t: ['trust center'] },
            ' or documentation.',
          ],
        },
      ],
    },
    {
      id: 'deletion',
      title: 'Deletion and return',
      blocks: [
        {
          p: [
            'During the term, you can export or delete customer personal data using the service. When the agreement ends, we will delete customer personal data within 30 days, except copies in encrypted backups, which expire within a further 35 days, and data we must keep by law, which we will continue to protect under this DPA.',
          ],
        },
        { p: ['On request, we will confirm deletion in writing.'] },
      ],
    },
    {
      id: 'audits',
      title: 'Audits',
      blocks: [
        {
          p: [
            'We will make available the information reasonably needed to show compliance with this DPA. This includes our security documentation, third-party audit reports when available, and penetration test summaries, shared under confidentiality.',
          ],
        },
        {
          p: [
            "If that information is not enough to meet a requirement of data protection laws or a supervisory authority, you may audit our relevant processing, no more than once in any 12 months unless required after a breach, with at least 30 days' notice, during business hours, at your cost, and in a way that does not disrupt the service or compromise other customers' data.",
          ],
        },
      ],
    },
    {
      id: 'transfers',
      title: 'International transfers',
      blocks: [
        {
          p: [
            'We may transfer customer personal data outside the EEA, the UK or Switzerland only with appropriate safeguards. Where we do, the SCCs are incorporated into this DPA by reference: Module 2 (controller to processor) and Module 3 (processor to processor), as applicable, with Clause 7 included, Option 2 of Clause 9 with the notice period in this DPA, the optional wording in Clause 11 omitted, and Clauses 17 and 18 governed by the laws and courts of Ireland. Annexes I and II of the SCCs are completed by Annexes 1 and 2 of this DPA.',
          ],
        },
        {
          p: [
            'For UK transfers, the UK International Data Transfer Addendum applies. For Swiss transfers, the SCCs apply with references to the GDPR read as references to the Swiss Federal Act on Data Protection.',
          ],
        },
        { p: ['Enterprise customers can choose the region where workspaces run and task content is stored.'] },
      ],
    },
    {
      id: 'liability',
      title: 'Liability',
      blocks: [
        {
          p: [
            "Each party's liability under this DPA is subject to the limitations of liability in the agreement, except where data protection laws do not allow such limits.",
          ],
        },
      ],
    },
    {
      id: 'term',
      title: 'Term',
      blocks: [
        {
          p: [
            'This DPA lasts for as long as we process customer personal data on your behalf, and ends automatically after deletion under the "Deletion and return" section.',
          ],
        },
      ],
    },
    {
      id: 'annex1',
      title: 'Annex 1: Details of processing',
      blocks: [
        {
          table: {
            head: ['Item', 'Details'],
            rows: [
              [['Subject matter'], ['Providing the service under the agreement']],
              [['Duration'], ['The term of the agreement, plus the deletion periods in this DPA']],
              [
                ['Nature of processing'],
                [
                  'Hosting, copying into isolated workspaces, analysis and modification by agents, transmission to model providers configured by the customer, and deletion',
                ],
              ],
              [['Purpose'], ['To carry out the tasks the customer and its users start, and to support and secure the service']],
              [
                ['Data subjects'],
                [
                  "Customer's users; people whose details appear in customer repositories, such as commit authors and contributors; and people whose data is contained in customer code or test fixtures",
                ],
              ],
              [
                ['Categories of data'],
                ['Names, usernames, email addresses, and any other personal data the customer chooses to include in repositories or task instructions'],
              ],
              [['Special categories'], ['None intended. The customer should not include special category data in repositories unless a task requires it']],
              [['Frequency'], ['Continuous, for as long as the customer uses the service']],
            ],
          },
        },
      ],
    },
    {
      id: 'annex2',
      title: 'Annex 2: Security measures',
      blocks: [
        {
          ul: [
            [
              { b: ['Isolation'] },
              ': each task runs in its own virtual machine with its own kernel, filesystem and process space, created for that task and destroyed afterwards.',
            ],
            [
              { b: ['No network in workspaces'] },
              ': workspaces cannot reach the internet, internal services or other workspaces. Dependencies are prepared in advance and mounted read-only.',
            ],
            [
              { b: ['Credential separation'] },
              ': GitHub tokens, which expire within one hour, and model keys are held in the control plane and never enter workspaces.',
            ],
            [
              { b: ['Encryption'] },
              ': TLS 1.2 or newer in transit; AES-256 at rest; keys in a managed key service with at least yearly rotation; per-account envelope encryption for secrets.',
            ],
            [
              { b: ['Access control'] },
              ': single sign-on and hardware security keys for all personnel; least-privilege, time-limited production access; weekly access reviews; no access to task content without customer permission.',
            ],
            [
              { b: ['Logging and monitoring'] },
              ': production access and administrative actions are logged; alerts for suspicious activity; logs kept for 30 days.',
            ],
            [
              { b: ['Secure development'] },
              ': peer review for every change, automated dependency and secret scanning, and an annual third-party penetration test.',
            ],
            [{ b: ['Resilience'] }, ': encrypted backups kept for 35 days, tested restores, and documented recovery procedures.'],
            [{ b: ['Incident response'] }, ': a documented plan with defined roles, practised at least yearly.'],
            [{ b: ['Vendor management'] }, ': security and privacy review of subprocessors before engagement and every year after.'],
          ],
        },
      ],
    },
    {
      id: 'annex3',
      title: 'Annex 3: Subprocessors',
      blocks: [
        {
          table: {
            head: ['Category', 'Purpose', 'Location'],
            rows: [
              [
                ['Cloud infrastructure provider'],
                ['Hosting of workspaces, databases and backups'],
                ['European Union or United States, as chosen by the customer'],
              ],
              [['Email delivery provider'], ['Sending sign-in links and service notifications'], ['United States']],
              [['Providers of the included models'], ['Running the models included in a plan, when a task uses them'], ['Depends on the model']],
              [['PayPal'], ['Processing subscription payments'], ['United States and European Union']],
              [['Customer support platform'], ['Handling support conversations'], ['United States']],
              [['Error monitoring service'], ['Diagnosing application errors, with task content excluded'], ['European Union']],
            ],
          },
        },
        {
          p: [
            'The names of each subprocessor are listed in the subprocessor list available through our ',
            { to: '/security', hash: 'policies', t: ['trust center'] },
            '.',
          ],
        },
      ],
    },
  ],
}
