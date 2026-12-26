# Daybit — End-User Software License Agreement (EULA)
**Proposed Proprietary Software License Draft for Public Beta Review**

*Document Version: 1.0.0-beta (PROPOSED DRAFT)*  
*Last Updated: November 2026*

---

> [!WARNING]
> **LEGAL NOTICE & STATUS:** This document is a **proposed draft** of a proprietary End-User Software License Agreement prepared for internal and legal counsel review. It is not yet a legally binding contract. 
> 
> Key commercial, jurisdictional, and liability terms are marked with `[DECISION NEEDED: ...]` and must be formally established by the Daybit project owner (`Nirav Joshi`) in consultation with qualified legal counsel before public distribution.
>
> References below to a Public Beta, a named licensor, Ahmedabad/Gujarat, or email/website addresses are draft text only. They are not approved legal, jurisdictional, identity, or release decisions. Do not present this document as an operative agreement.

---

### SUMMARY OF KEY TERMS (NON-BINDING SUMMARY)
- **Proprietary Software:** Daybit is proprietary software. You are granted a limited license to install and run the application; you do not own the software itself.
- **Local Tracking Scope (draft):** Browser active time is measured by the desktop agent and stored as daily browser-family aggregates. Browser domain observations are qualitative and do not contain website durations. Full URLs and keystrokes are not recorded. These are product requirements; legal wording and technical implementation still require release review.
- **Beta Software ("AS-IS"):** This release is a Public Beta. It is provided without commercial warranty of uninterrupted or defect-free operation.
- **No Surveillance Use:** You may not use Daybit to monitor other individuals without their explicit, lawful consent under applicable privacy laws.
- **Local Responsibility:** You are solely responsible for maintaining local backups of your SQLite database and data exports.

---

## 1. Parties and Agreement Acceptance

This End-User Software License Agreement ("**Agreement**" or "**EULA**") is proposed to be entered into between:

1. **Licensor:** `[DECISION NEEDED: Legal Entity Name / Nirav Joshi, operating as Daybit]` ("**Licensor**", "**Company**", "**we**", or "**us**"), and
2. **Licensee:** The individual or legal entity downloading, installing, or operating the Daybit software ("**Licensee**" or "**you**").

By downloading, installing, copying, or executing the Daybit desktop application or Daybit browser extensions (collectively, the "**Software**"), you indicate that you have read, understood, and agree to be bound by the terms of this Agreement. If you do not agree, you must not download, install, or use the Software.

---

## 2. Beta Software Status and Pre-Release Disclaimer

2.1. **Beta Designation:** You acknowledge that the Software is provided under a **Public Beta** designation. The Software is pre-release software undergoing testing and refinement.

2.2. **Risk Acknowledgement:** You acknowledge that the Software may contain bugs, defects, calculation discrepancies, or operational errors, and that tracking cycles, graph renderings, or data schemas may change between beta updates.

2.3. **No Mission-Critical Reliance:** The Software is designed solely as a personal productivity and self-quantification tool. It is not designed, intended, or certified for use in critical systems, safety-critical environments, enterprise employee surveillance, billing compliance, or legal evidentiary records.

---

## 3. License Grant and Permitted Uses

3.1. **Evaluation and Personal Use License:** Subject to your ongoing compliance with this Agreement, Licensor grants you a personal, non-exclusive, non-transferable, non-sublicensable, revocable license to:
- Download, install, and execute executable binaries of the Software on computers and operating systems owned or controlled by you;
- Install and execute the Daybit companion browser extension in compatible web browsers strictly for personal tracking synchronization with your local desktop instance.

3.2. **Commercial & Workplace Use:**  
`[DECISION NEEDED: Specify whether commercial/workplace use on an employer-issued machine is permitted during the Public Beta for free, or whether a separate commercial/enterprise tier is contemplated.]`  
*Current Draft Term:* You may execute the Software on your primary workplace workstation solely for personal time and productivity self-management, provided such use complies with your employer's acceptable use policies.

---

## 4. Restrictions and Prohibited Conduct

Except as expressly authorized in this Agreement or permitted by mandatory non-waivable statutory law, you shall NOT:

1. **No Sublicensing or Distribution:** Sell, resell, rent, lease, sublicense, distribute, assign, host, or commercially exploit the Software or any compiled binary thereof.
2. **No Unauthorized Modification or Reverse Engineering:** Decompile, disassemble, reverse engineer, decrypt, or attempt to derive the underlying source code of compiled binary components of the Software (except to the extent such restriction is prohibited by applicable copyright law for interoperability purposes).
3. **No Circumvention:** Bypass, circumvent, or defeat any operational boundaries, security mechanisms, privacy sanitization routines, or licensing controls implemented in the Software.
4. **No Derivative Works:** Create derivative works, modifications, or wrapper distributions based on the Software.
5. **No Unlawful Surveillance:** Deploy or use the Software as spyware, employee-monitoring software, or unauthorized surveillance software to monitor any computer user without their prior, affirmative, and lawful written consent under applicable wiretap, surveillance, and labor regulations.
6. **No Removal of Notices:** Alter, remove, or obscure any proprietary copyright notices, trademark symbols, or open-source attribution notices contained within the Software.

---

## 5. Intellectual Property and Open-Source Components

5.1. **Ownership of Software:** Licensor retains all worldwide right, title, interest, copyright, trade secret, trademark, and other intellectual property rights in and to the Software, including its source code, compiled binaries, user interface designs, themes, icons, sound synthesis routines, branding, and documentation.

5.2. **Third-Party Open-Source Software:** The Software incorporates third-party open-source components licensed under permissive licenses (e.g., MIT, Apache-2.0, ISC, BSD-3-Clause, MPL-2.0). Your rights and obligations regarding those specific components are governed by their respective open-source licenses as set forth in [`THIRD-PARTY-LICENSES.md`](./THIRD-PARTY-LICENSES.md). Nothing in this Agreement limits or supersedes your rights under applicable open-source license grants.

5.3. **Feedback:** If you submit feedback, suggestions, bug reports, or feature requests to Licensor, you grant Licensor a perpetual, irrevocable, worldwide, royalty-free license to use, incorporate, and commercialize such feedback without restriction or financial obligation to you.

---

## 6. User Data Ownership, Privacy, and Local Backups

6.1. **User Ownership of Tracked Data:** You retain sole and exclusive title, ownership, and copyright in and to all activity records, database contents, study logs, notes, and productivity metrics generated by your use of the Software ("**User Data**").

6.2. **No Remote Data Hosting:** You acknowledge and agree that:
- The Software functions on a local-first basis and does not upload, replicate, or host your User Data on cloud servers operated by Licensor;
- Licensor has no custody, control, or visibility into your User Data;
- Licensor is technically incapable of recovering your User Data in the event of hardware failure, operating system reinstallation, database corruption, or user deletion.

6.3. **Sole Responsibility for Local Backups:** You are solely responsible for exporting, backing up, and safeguarding your local SQLite database files (`%APPDATA%\app.daybit.desktop\daybit.db` on Windows; resolved by Tauri's `app_data_dir()`) and exported JSON files.

6.4. **Privacy Policy Compliance:** The Software processes data in strict accordance with the [Daybit Privacy Policy](./PRIVACY-POLICY.md).

---

## 7. Disclaimer of Warranties

> [!CAUTION]
> `[DECISION NEEDED: Legal counsel review required for consumer law enforceability (e.g., EU Consumer Rights Directive, Indian Consumer Protection Act, US UCC warranties). The following standard "AS-IS" beta disclaimer is proposed for review.]`

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW:
1. THE SOFTWARE IS PROVIDED ON AN **"AS IS"** AND **"AS AVAILABLE"** BASIS, WITH ALL FAULTS AND DEFECTS.
2. LICENSOR EXPRESSLY DISCLAIMS ALL WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHERWISE, INCLUDING BUT NOT LIMITED TO IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, QUIET ENJOYMENT, ACCURACY, AND NON-INFRINGEMENT.
3. LICENSOR DOES NOT WARRANT THAT:
   - THE FUNCTIONS CONTAINED IN THE SOFTWARE WILL MEET YOUR REQUIREMENTS;
   - THE OPERATION OF THE SOFTWARE WILL BE UNINTERRUPTED, BUG-FREE, OR SECURE;
   - TIME TRACKING CALCULATIONS OR METRICS WILL BE 100% ERROR-FREE;
   - DEFECTS WILL BE CORRECTED IMMEDIATELY.

---

## 8. Limitation of Liability

> [!CAUTION]
> `[DECISION NEEDED: Liability limitations must be vetted under local governing law. In many jurisdictions, liability for willful misconduct, gross negligence, or death/personal injury cannot be excluded.]`

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW:
1. **EXCLUSION OF CONSEQUENTIAL DAMAGES:** IN NO EVENT SHALL LICENSOR, ITS DIRECTORS, EMPLOYEES, CONTRIBUTORS, OR AGENTS BE LIABLE TO YOU OR ANY THIRD PARTY FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, PUNITIVE, OR EXEMPLARY DAMAGES (INCLUDING DAMAGES FOR LOSS OF PROFITS, DATA CORRUPTION, DATA LOSS, SYSTEM DOWNTIME, GOODWILL, OR WORK STOPPAGE) ARISING OUT OF OR IN CONNECTION WITH THIS AGREEMENT OR THE USE OF OR INABILITY TO USE THE SOFTWARE, EVEN IF LICENSOR HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.
2. **AGGREGATE MONETARY CAP:**  
   `[DECISION NEEDED: Establish the nominal liability cap for the free Public Beta.]`  
   *Proposed Term:* LICENSOR'S TOTAL CUMULATIVE LIABILITY UNDER THIS AGREEMENT SHALL BE STRICTLY LIMITED TO:
   - THE TOTAL AMOUNT ACTUALLY PAID BY YOU TO LICENSOR FOR THE SOFTWARE IN THE TWELVE (12) MONTHS PRECEDING THE CLAIM, OR
   - THE SUM OF **₹1,000 INR** (OR **$50.00 USD** IF LICENSED OUTSIDE INDIA), WHICHEVER IS GREATER.

---

## 9. Term and Termination

9.1. **Term:** This Agreement is effective from the date you download or install the Software and remains in effect until terminated.

9.2. **Termination by You:** You may terminate this Agreement at any time by uninstalling and deleting all copies of the Software in your possession or control.

9.3. **Termination by Licensor:** Licensor may terminate this Agreement immediately without prior notice if you breach any term of this Agreement. Licensor reserves the right to discontinue the Public Beta at any time at its sole discretion.

9.4. **Effect of Termination:** Upon termination, the license grants set forth in Section 3 shall immediately cease. You must uninstall the Software and permanently delete all binary copies. Sections 4, 5, 6.1, 7, 8, 10, and 11 shall survive any termination.

---

## 10. Governing Law, Jurisdiction, and Dispute Resolution

> [!IMPORTANT]
> `[DECISION NEEDED: Formal legal selection of governing law, court venue, and dispute resolution mechanism.]`

*Proposed Option A (Domestic Baseline — India):*
- **Governing Law:** The laws of the Republic of India, without regard to conflict of law principles.
- **Jurisdiction:** The competent civil courts situated in **Ahmedabad, Gujarat, India** shall have exclusive territorial and subject-matter jurisdiction over all disputes arising out of or related to this Agreement.
- **Arbitration (Optional):** Disputes shall be resolved through binding individual arbitration administered in Ahmedabad under the Arbitration and Conciliation Act, 1996.

*Proposed Option B (International Alternative — e.g., United States / Delaware or UK):*
- `[Alternative formulation for international corporate entity if incorporated offshore.]`

`[DECISION NEEDED: Class Action Waiver clause enforceability to be confirmed by legal counsel.]`

---

## 11. General Provisions

11.1. **Entire Agreement:** This Agreement, together with the Privacy Policy and Third-Party Licenses, constitutes the entire agreement between you and Licensor regarding the Software and supersedes all prior negotiations, proposals, or understandings.

11.2. **Severability:** If any provision of this Agreement is held to be invalid, illegal, or unenforceable, the validity, legality, and enforceability of the remaining provisions shall not be affected or impaired.

11.3. **No Waiver:** Failure by Licensor to enforce any provision shall not constitute a waiver of future enforcement of that or any other provision.

11.4. **Export Control:** You agree to comply with all applicable export and import control laws and regulations in your jurisdiction.

---

## 12. Contact Information

For inquiries regarding this Agreement or licensing permissions:

- **Licensor Contact:** `[DECISION NEEDED: Nirav Joshi / Legal Entity Name]`
- **Official Licensing Email:** `[legal@daybit.app / contact@daybit.app]`
- **Website:** `[https://daybit.app]`

