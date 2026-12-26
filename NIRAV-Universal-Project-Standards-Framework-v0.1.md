# NIRAV Universal Project Standards Framework (NUPSF)

**Document ID:** NIRAV-STD-UNIVERSAL-001\
**Version:** 0.1\
**Status:** Draft --- proposed for review and approval\
**Created:** 3 November 2026\
**Owner:** NIRAV\
**Applies to:** NIRAV software products, platforms, applications,
services, internal tools and AI-enabled systems\
**Jurisdiction baseline:** India, with additional jurisdictional review
wherever a product, user, transaction, data subject or service crosses
borders

------------------------------------------------------------------------

## 1. Purpose

This framework establishes the common engineering, product-quality,
security, privacy, operational and governance baseline for projects
developed by NIRAV.

It is intended to cover different software categories, including (but
not limited to):

-   Restaurant and food-service management
-   AI chatbots, copilots and agentic systems
-   Car dealership, vehicle, workshop and fleet management
-   Healthcare and clinic management
-   School, college and learning management
-   Hotel and hospitality management
-   CRM, ERP and business-management systems
-   Inventory, warehouse and procurement systems
-   Logistics, delivery and transport systems
-   E-commerce and multi-vendor marketplaces
-   Booking, appointment and service platforms
-   SaaS products and internal business tools

The framework creates a consistent foundation. It does **not** force
every category to use the same workflows, database model, architecture
or technology stack.

## 2. Relationship with other NIRAV standards

### 2.1 Universal framework

NUPSF defines controls that should apply to nearly every NIRAV project,
subject to documented risk-based exceptions.

### 2.2 NIRAV-LEGAL-001

NIRAV-LEGAL-001 v2.0 remains a mandatory governing standard for the
subject matter within its scope. Its intellectual-property,
independent-development, AI-agent, dependency, asset, security,
documentation, approval and change-control requirements must not be
weakened by this framework.

Its marketplace, e-commerce, seller, GST/TDS, RBI settlement and
marketplace-specific provisions apply when the project or feature falls
within that scope. They must not be copied mechanically into unrelated
products.

For every project, create a legal and regulatory applicability
assessment. Identify which parts of NIRAV-LEGAL-001 apply, which do not
apply, and which require additional sector-specific standards or
professional review.

### 2.3 Category-specific standards

Each project category must have its own category pack. A category pack
adds domain workflows, data entities, roles, integrations, operational
controls, risks, legal requirements and acceptance criteria.

If standards conflict, do not silently choose one. Record the conflict,
assess the impact and obtain an authorised decision. Applicable law and
binding regulatory requirements take precedence over internal
preferences.

## 3. Governing principles

Every NIRAV project must be developed according to these principles:

1.  **User and business purpose first:** Define the real problem, users,
    operating context and measurable outcomes before selecting
    technology.
2.  **Independent development:** Research common patterns and competitor
    capabilities, but create original requirements, code, design,
    content and branding.
3.  **Security and privacy by design:** Build safeguards into
    architecture and workflows rather than adding them at the end.
4.  **Least privilege:** Every person, service and agent receives only
    the permissions necessary for its task.
5.  **Data integrity:** Important records and state transitions must be
    accurate, traceable and protected against unauthorised alteration.
6.  **Reliability:** Design for failures, retries, recovery, degraded
    operation and safe maintenance.
7.  **Accessibility and inclusion:** Make interfaces usable across
    supported devices, input methods and assistive technologies.
8.  **Maintainability:** Prefer understandable, modular and documented
    systems over unnecessary complexity.
9.  **Evidence-based decisions:** Record material assumptions, research,
    risks, approvals and test results.
10. **Honest status reporting:** Never claim that a feature, test,
    security control, licence or compliance requirement is complete
    without evidence.
11. **Human accountability:** Automation and AI do not remove the need
    for accountable owners, review and escalation.
12. **Proportionate controls:** Apply stronger controls where the system
    handles sensitive data, money, safety-critical decisions or
    high-impact operations.

## 4. Project classification and risk assessment

Before architecture or implementation, classify the project.

### 4.1 Product profile

Record:

-   Product name and project owner
-   Project category and subcategories
-   Intended users and user roles
-   Countries and regions served
-   Business model and revenue flows
-   Data types collected, generated, processed and shared
-   External systems and service providers
-   Whether the system handles money, health, identity, children,
    location, biometrics, employment, education, safety or other
    sensitive/high-impact information
-   Availability and recovery expectations
-   Expected scale, peak usage and growth assumptions
-   Mobile, desktop, web, API, kiosk, device or offline requirements

### 4.2 Risk tier

Assign a provisional risk tier and document the reasoning:

-   **Tier 1 --- Standard:** Low-impact productivity or informational
    software with limited personal data and no material financial or
    safety consequences.
-   **Tier 2 --- Business-critical:** Systems supporting important
    business operations, customer records, payments, inventory,
    workforce or service delivery.
-   **Tier 3 --- High-impact / regulated:** Systems processing sensitive
    personal data, children's data, health information, financial
    activity, identity credentials, safety-related operations or
    regulated-sector workflows.
-   **Tier 4 --- Safety-critical / highly consequential:** Systems whose
    failure or incorrect output could plausibly cause serious physical,
    financial, legal or societal harm.

The tier is a planning aid, not a legal classification. A project may
require additional controls even if its overall tier is low. Reassess
the tier when scope or data use changes.

## 5. Product discovery and requirements

Every project must have a written product brief before substantial
implementation.

The brief must cover:

-   Problem statement and intended outcomes
-   User groups, roles and key user journeys
-   Functional requirements and explicit exclusions
-   Non-functional requirements
-   Business rules and operational constraints
-   Data inputs, outputs, ownership and retention needs
-   Integrations and dependencies
-   Accessibility and supported devices
-   Error, exception and recovery scenarios
-   Privacy, security, legal and sector-specific questions
-   Success metrics and acceptance criteria

Requirements must distinguish:

-   **Must have:** Required for safe or usable launch.
-   **Should have:** Important but not a launch blocker if explicitly
    deferred.
-   **Could have:** Valuable enhancement.
-   **Not in scope:** Explicitly excluded.

Do not treat competitor feature lists as requirements. Validate features
against the actual users, business model, operating environment and
risk.

## 6. UX, UI and accessibility baseline

Every user-facing project must:

-   Use a consistent design system for typography, spacing, colour,
    components, states and interaction patterns.
-   Provide clear navigation, labels, feedback, empty states, loading
    states and error messages.
-   Support responsive layouts across the declared viewport and device
    range.
-   Prevent unintended horizontal overflow and clipped content.
-   Handle long text, localisation, different date/time formats and
    relevant currency/number formats.
-   Provide keyboard navigation and visible focus states where
    applicable.
-   Use semantic structure, accessible names and sufficient contrast.
-   Avoid communicating essential information through colour alone.
-   Confirm destructive or high-impact actions and provide appropriate
    recovery paths.
-   Make permissions, consent, fees, recurring charges and material
    consequences clear before the user commits.
-   Avoid deceptive patterns, manipulative defaults and hidden material
    information.

Adopt WCAG 2.2 AA as the default accessibility target where applicable,
unless a documented reason and approved alternative exists. This is an
engineering target, not a claim of legal compliance.

Responsive testing must use representative narrow, medium and wide
viewports, plus real-device checks for critical mobile flows.

## 7. Architecture and engineering

### 7.1 Architecture selection

Choose architecture based on product requirements, team capability,
scale, risk, integration needs and operational maturity.

Do not mandate microservices, a particular framework, cloud vendor or
programming language for every project. A modular monolith may be
appropriate for many early products; distributed services may be
justified by independently scalable domains, organisational boundaries
or reliability needs.

Record architecture decisions and trade-offs.

### 7.2 Modularity

Separate business domains and responsibilities. Define clear boundaries
for:

-   User interface / presentation
-   Application workflows and use cases
-   Domain rules and entities
-   Data persistence
-   External integrations
-   Background jobs and event processing
-   Authentication, authorisation and audit
-   Observability and operational tooling

Avoid coupling business rules directly to UI components or a specific
third-party provider.

### 7.3 APIs and integrations

For each API or integration:

-   Define ownership, purpose, data exchanged and trust boundary.
-   Authenticate and authorise every protected operation.
-   Validate inputs and outputs.
-   Apply timeouts, rate limits and bounded retries.
-   Use idempotency for operations that may be repeated.
-   Verify webhook signatures and prevent replay/duplicate processing.
-   Version public or long-lived contracts.
-   Document error handling, availability assumptions and fallback
    behaviour.
-   Avoid exposing internal implementation details or secrets.

### 7.4 Data and database design

Every project must define:

-   Core entities and relationships
-   Data ownership and access boundaries
-   Unique identifiers and lifecycle states
-   Validation and integrity constraints
-   Transaction boundaries
-   Retention, archival and deletion rules
-   Audit requirements
-   Backup and restoration approach
-   Migration and rollback strategy

Use transactions and constraints to protect important invariants. Avoid
relying solely on frontend validation. Store dates, times, currencies,
quantities and measurements using appropriate types and explicit
units/time zones. Do not use binary floating-point for financial
amounts.

### 7.5 Asynchronous processing

For background jobs, queues and events, define retry limits,
idempotency, deduplication, dead-letter handling, observability and
recovery procedures. Do not assume that a message or webhook is
delivered exactly once.

## 8. Identity, access control and account security

Every project must document its identity model and roles.

Baseline requirements:

-   Secure authentication appropriate to risk.
-   Strong password storage using a recognised password-hashing approach
    if passwords are used.
-   Secure session and token lifecycle management.
-   Multi-factor authentication for privileged and high-risk access, and
    for other roles where risk requires it.
-   Server-side authorisation checks on every protected action.
-   Least-privilege role and permission design.
-   Separation of duties for sensitive administrative or financial
    actions.
-   Secure account recovery and credential reset.
-   Rate limiting and abuse protection.
-   Session revocation and account disablement.
-   Audit records for privileged and sensitive actions.
-   Protection against common web and API vulnerabilities.

Do not rely on hiding buttons or routes in the frontend as an
access-control mechanism. Tenant, organisation, branch, seller, patient,
student or customer boundaries must be enforced on the server and tested
for cross-boundary access.

## 9. Privacy and data governance

Before collecting personal data, define the purpose and lawful
basis/permission model as applicable, data categories, recipients,
processors, retention, deletion and user rights.

Minimum expectations:

-   Collect only data needed for stated purposes.
-   Explain collection and use in clear language.
-   Avoid using production personal data in development and testing
    unless specifically authorised and protected.
-   Restrict access to personal data.
-   Encrypt data in transit and protect stored data according to risk.
-   Define retention and deletion processes.
-   Maintain records of important data sharing and processing.
-   Assess vendors and processors.
-   Provide appropriate user access, correction, deletion, grievance or
    other rights workflows where required.
-   Have a process for privacy incidents and data breaches.
-   Review analytics, advertising, tracking and AI uses for privacy
    impact.

India's DPDP framework and rules must be assessed against their
applicable commencement dates and the project's actual processing. Do
not assume all provisions commence simultaneously or that a generic
privacy notice is sufficient. Obtain qualified legal review where
needed.

## 10. Application security and secure development

Use a documented secure development lifecycle.

Baseline controls:

-   Threat modelling for material features and trust boundaries.
-   Secure coding and peer review.
-   Dependency inventory and vulnerability scanning.
-   Secret management outside source code and client bundles.
-   Input validation, output encoding and safe query construction.
-   CSRF, XSS, injection, SSRF and access-control protections as
    applicable.
-   Secure file upload and download handling.
-   Appropriate encryption and key management.
-   Security headers and transport security.
-   Environment separation for development, test, staging and
    production.
-   Security logging without unnecessarily recording secrets or
    sensitive data.
-   Vulnerability reporting, triage and remediation.
-   Periodic security testing proportionate to risk.

Use recognised references such as OWASP ASVS and OWASP API Security Top
10 as applicable. Select and document the required verification level
based on risk; do not claim certification merely because a checklist was
consulted.

## 11. AI, machine learning and automated decision systems

For any AI-enabled feature, document:

-   Intended task and users
-   Model/provider and version where known
-   Data sent to the model and its permitted use
-   Whether data may be retained or used for provider training
-   Retrieval sources and source permissions
-   Tool permissions and action boundaries
-   Known limitations and failure modes
-   Human review and escalation rules
-   Evaluation datasets and quality metrics
-   Abuse, prompt-injection and data-exfiltration risks
-   Logging, retention and user disclosure
-   Fallback behaviour when the model or provider is unavailable

Required safeguards according to risk:

-   Treat user input, retrieved documents, webpages and tool output as
    untrusted data.
-   Do not let untrusted content override system policy or authorisation
    rules.
-   Give agents only the minimum tools and permissions needed.
-   Require confirmation before consequential, external or irreversible
    actions.
-   Validate tool arguments and outputs server-side.
-   Separate model suggestions from verified facts and executed actions.
-   Protect against prompt injection, insecure output handling,
    sensitive-data disclosure and excessive agency.
-   Evaluate hallucination, refusal, bias, robustness and task
    completion.
-   Provide human escalation for high-impact or uncertain decisions.
-   Never represent AI output as professional medical, legal, financial
    or safety advice without an appropriate, validated and legally
    reviewed product design.

AI-generated code, content, images and other outputs remain subject to
intellectual-property, licence, privacy, security and quality review
under NIRAV-LEGAL-001.

## 12. Reliability, performance and continuity

Every project must define service expectations appropriate to its risk
and business use.

Record:

-   Availability target and measurement method
-   Performance targets for key user journeys
-   Expected load and peak patterns
-   Recovery Time Objective (RTO)
-   Recovery Point Objective (RPO)
-   Backup frequency, retention and access controls
-   Restore-test frequency
-   Dependency and provider failure behaviour
-   Maintenance and deployment approach
-   Incident severity levels and escalation owners

Implement health checks, monitoring, alerting and structured logs. Test
backup restoration; a backup that has never been restored is not proven
recoverable.

For critical workflows, define safe degraded behaviour and manual
fallback procedures.

## 13. Testing and quality assurance

Testing must be planned before implementation and tied to acceptance
criteria.

Use an appropriate combination of:

-   Unit tests
-   Integration tests
-   API/contract tests
-   End-to-end tests
-   Permission and tenant-isolation tests
-   Accessibility tests
-   Responsive/device tests
-   Performance and load tests
-   Security tests
-   Backup and recovery tests
-   User acceptance tests
-   AI evaluations, where applicable

Critical business rules and failure paths must be tested, not just the
happy path. Record test environment, date, scope, result and unresolved
defects.

A test is not passed unless it was actually executed and its result
observed.

## 14. Observability, support and operations

Each production project must define:

-   Operational owner and support contact
-   Monitoring and alert ownership
-   Incident severity and response process
-   Error and performance dashboards
-   Audit log access and retention
-   Customer/user support and grievance path, where relevant
-   Maintenance windows and communication process
-   Vendor escalation path
-   Operational runbooks
-   Release and rollback procedure

Logs must be useful for diagnosis without becoming an uncontrolled store
of personal data, credentials or confidential business information.

## 15. Documentation and project records

Maintain documentation proportionate to the project, including:

-   Product brief and scope
-   User roles and permission matrix
-   Architecture diagram and decision records
-   Data model and data dictionary
-   API and integration contracts
-   Threat model and risk register
-   Privacy/data-flow record
-   Dependency and licence register
-   Asset provenance register
-   Environment and deployment instructions
-   Test plan and test evidence
-   Backup and recovery runbook
-   Incident response runbook
-   Release notes and change log
-   Known limitations and deferred work

Documentation must reflect the actual implementation. Update it when
material behaviour changes.

## 16. Third-party services, dependencies and assets

Before adoption, record the exact provider/package/asset, version,
official source, licence or service terms, commercial-use rights, data
handling, security posture, cost model, availability dependency and exit
strategy.

Check whether the project can lawfully use, modify, redistribute or
commercially deploy the dependency or asset. Review relevant
vulnerabilities and compatibility. Do not assume that public
availability means permission to use.

For critical services, assess vendor lock-in, exportability, data
portability and a reasonable migration or shutdown plan.

Follow NIRAV-LEGAL-001 for the required APPROVED / REQUIRES REVIEW /
REJECTED decision status.

## 17. Financial and business-critical operations

If a project handles money, payments, billing, subscriptions, refunds,
commissions, payroll, accounting or financial records:

-   Define authoritative records and reconciliation processes.
-   Use precise monetary types and explicit currency.
-   Record immutable or traceable transaction history.
-   Make sensitive operations idempotent.
-   Separate business events from payment-provider status.
-   Verify provider callbacks and settlement reports.
-   Define refund, reversal, adjustment and dispute handling.
-   Enforce approval and separation-of-duty controls.
-   Reconcile internal records with external providers.
-   Assess applicable RBI, tax, accounting and sector rules.

Do not assume marketplace-specific settlement or GST rules apply to
every project. Determine the actual business model and legal role first.

## 18. Sector and category-specific compliance

A universal checklist is not enough for regulated or specialised
sectors.

Each project must have a sector applicability register. Examples
include:

-   Food services: food safety, licences, hygiene, allergen and menu
    information, weighing/packaging where applicable.
-   Healthcare: health-data confidentiality, clinical safety,
    medical-device/software classification where relevant, professional
    accountability and record retention.
-   Education: children's data, guardian permissions where applicable,
    student records, safeguarding and institutional requirements.
-   Automotive: vehicle and ownership records, service history,
    warranty, insurance, safety and transport rules as applicable.
-   Hospitality: guest identity, accommodation rules, payments, safety,
    accessibility and local licensing.
-   Finance: regulated activity boundaries, KYC/AML, payment rules,
    disclosures and recordkeeping where applicable.
-   Logistics: transport, labour, safety, location tracking and
    proof-of-delivery requirements.
-   E-commerce: consumer, marketplace, product, tax, payment and seller
    obligations covered by applicable law and NIRAV-LEGAL-001.

This list is illustrative, not exhaustive. The category pack must
identify the actual laws, regulators, licences, standards and
professional reviews relevant to the product's location and operation.

## 19. Development workflow and approval gates

### Gate 1 --- Project intake

-   Project category and owner identified.
-   Product purpose and users documented.
-   Jurisdictions and business model recorded.
-   Initial risk tier assigned.
-   Applicable standards identified.

### Gate 2 --- Discovery and research

-   User and operational workflows understood.
-   Competitor research limited to lawful, non-confidential information.
-   Open-source and third-party candidates identified.
-   Requirements separated from observations and assumptions.
-   Research gaps recorded.

### Gate 3 --- Architecture and design

-   Architecture and data model documented.
-   Trust boundaries and threat model reviewed.
-   Roles and permissions defined.
-   Privacy and sector applicability assessed.
-   Integrations, dependencies and assets reviewed.
-   Acceptance criteria and test plan prepared.

### Gate 4 --- Implementation readiness

-   Blocking legal, security, privacy and licensing questions resolved
    or explicitly held.
-   Required decisions recorded.
-   Implementation scope authorised.
-   No unresolved blocker is silently treated as approved.

### Gate 5 --- Verification

-   Required tests executed.
-   Security and permission checks completed.
-   Backup and recovery evidence obtained where required.
-   Documentation updated.
-   Outstanding risks accepted by an authorised owner or work remains
    blocked.

### Gate 6 --- Release readiness

-   Production configuration reviewed.
-   Monitoring and support ready.
-   Incident and rollback plans ready.
-   Privacy notices and user-facing disclosures reviewed.
-   Required legal, commercial and operational approvals obtained.
-   Release explicitly authorised.

### Gate 7 --- Post-release

-   Monitor incidents, errors, performance and user feedback.
-   Track vulnerabilities and dependency changes.
-   Review access and vendor permissions.
-   Reassess risks after material changes.
-   Record lessons learned and corrective actions.

## 20. Decision statuses

Use these statuses for features, architecture choices, dependencies,
integrations, assets, risks and release decisions:

-   **APPROVED:** Evidence, testing and required authorisations support
    proceeding within the stated scope.
-   **REQUIRES REVIEW:** Evidence, permission, testing, professional
    advice or an authorised decision is still needed.
-   **REJECTED:** The approach is prohibited, unauthorised, unsafe or
    carries unacceptable risk.

A technically working feature is not automatically approved. An approval
must identify its scope and any conditions.

## 21. Change management

For material changes, record:

-   What is changing and why
-   Affected users, data, workflows and systems
-   Security, privacy, legal, financial and operational impact
-   Migration and rollback plan
-   Tests required
-   Approver and date
-   Updated documentation

Do not silently weaken this framework or NIRAV-LEGAL-001. Changes to
standards require a versioned proposal, rationale, impact assessment and
approval.

## 22. Project category pack template

Every NIRAV project category must have a separate document using this
structure:

1.  Category definition and scope
2.  Typical business models and operating environments
3.  User types, roles and permission matrix
4.  End-to-end workflows
5.  Core domain entities and relationships
6.  Business rules and state machines
7.  Category-specific UI/UX requirements
8.  Integrations and external dependencies
9.  Data sensitivity and privacy requirements
10. Security and abuse scenarios
11. Sector-specific laws, licences and standards
12. Financial, tax and payment considerations
13. Reliability and operational requirements
14. Reporting, analytics and audit requirements
15. Competitor/product research findings
16. Open-source project research and licence review
17. Recommended architecture options and trade-offs
18. Essential, recommended, advanced and optional features
19. Acceptance criteria and test scenarios
20. Unresolved questions and approval status

Each category pack must clearly label statements as:

-   **Industry practice:** A pattern commonly found in the category.
-   **Observed product implementation:** A feature or workflow found in
    a named product, with evidence.
-   **Best-practice recommendation:** A reasoned engineering or
    operational recommendation.
-   **NIRAV proposal:** A suggested requirement that has not yet been
    approved.
-   **NIRAV approved requirement:** A decision explicitly approved for
    NIRAV.
-   **Legal/regulatory requirement:** A requirement supported by current
    authoritative legal or regulatory sources, with jurisdiction and
    review date.
-   **Open question:** A matter that remains unresolved.

## 23. Initial category research register

The following categories are proposed for research. This is a planning
register, not a claim that research is complete.

  -----------------------------------------------------------------------
  Category                Research status         Main areas to
                                                  investigate
  ----------------------- ----------------------- -----------------------
  E-commerce /            First-pass customer     Catalogue, offers,
  marketplace             storefront and seller   checkout, seller
                          portal research         operations, payments,
                          completed; not a full   fulfilment, returns,
                          audit                   compliance

  Restaurant management   Not started             POS, tables, menus,
                                                  kitchen display,
                                                  orders, reservations,
                                                  stock, staff, delivery

  AI chatbot / agent      Not started             Conversation design,
  platform                                        retrieval,
                                                  model/provider
                                                  selection, tools,
                                                  memory, safety,
                                                  evaluation, human
                                                  handoff

  Car / dealership /      Not started             Vehicle records,
  workshop management                             inventory, leads,
                                                  sales, test drives,
                                                  service, parts,
                                                  warranties, fleet

  Healthcare / clinic     Not started             Patient registration,
  management                                      appointments, clinical
                                                  records, prescriptions,
                                                  billing, consent,
                                                  privacy, safety

  School / college        Not started             Admissions, student
  management                                      records, attendance,
                                                  timetables, exams,
                                                  fees, parent/guardian
                                                  access

  Hotel / hospitality     Not started             Property, rooms,
  management                                      reservations,
                                                  check-in/out,
                                                  housekeeping, billing,
                                                  channel integrations

  CRM                     Not started             Leads, contacts,
                                                  accounts, pipelines,
                                                  activities,
                                                  communication,
                                                  automation, reporting

  ERP / business          Not started             Finance, procurement,
  operations                                      sales, inventory, HR,
                                                  approvals, reporting

  Inventory / warehouse   Not started             SKU/location models,
                                                  receiving, put-away,
                                                  picking, transfers,
                                                  cycle counts,
                                                  traceability

  Logistics / fleet       Not started             Dispatch, routing,
                                                  vehicles, drivers,
                                                  tracking, delivery
                                                  evidence, exceptions

  Booking / appointments  Not started             Availability,
                                                  calendars, resources,
                                                  deposits, cancellation,
                                                  reminders, no-shows

  SaaS platform           Not started             Tenant isolation,
                                                  plans, billing,
                                                  provisioning, quotas,
                                                  admin, audit, data
                                                  export/deletion
  -----------------------------------------------------------------------

Research status must be updated only when work has genuinely been
completed. A first-pass review must never be represented as a complete
audit.

## 24. Research and evidence rules

For each category:

-   Prefer official product documentation, official legal/regulatory
    sources, technical documentation and original repositories.
-   Use independent reviews and community discussions as supplementary
    evidence, not as definitive proof.
-   Record source, date accessed, version/region where relevant and what
    the source actually establishes.
-   Distinguish product availability by country, plan, customer type and
    release stage.
-   Verify current licensing from the actual repository and relevant
    files; repository labels alone may be insufficient.
-   Do not copy source code, proprietary assets, confidential material
    or distinctive protected expression.
-   Record uncertainty and conflicting evidence.
-   Do not claim that a feature is an industry standard merely because
    one product offers it.

## 25. Governance and ownership

Each project must identify accountable owners for:

-   Product and business decisions
-   Engineering and architecture
-   Security
-   Privacy and data governance
-   Legal/regulatory review
-   Operations and incident response
-   Release approval

One person may hold multiple roles in a small project, but sensitive
actions should still use appropriate separation of duties and
independent review where risk requires it.

## 26. Limitations and legal notice

This framework is an internal engineering and project-governance
baseline. It is not legal advice, a regulatory certification, a security
certification or a guarantee of compliance.

Laws, rules, standards, provider terms and product capabilities change.
Verify authoritative current sources and obtain qualified professional
advice for material legal, regulatory, medical, financial, safety or
other high-impact questions.

## 27. Approval and change history

**Current status:** Draft --- proposed for review and approval.\
**No universal framework approval is implied by creating this draft.**

  -----------------------------------------------------------------------
  Version                 Date                    Change
  ----------------------- ----------------------- -----------------------
  0.1                     3 November 2026         Initial universal
                                                  framework draft and
                                                  category research
                                                  register

  -----------------------------------------------------------------------

------------------------------------------------------------------------

**NIRAV governing principle:** A shared engineering foundation;
category-specific product design; evidence-backed approvals; no
unverified claims; no unauthorised implementation.
