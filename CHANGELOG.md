<!--
SPDX-FileCopyrightText: 2026 Junctura Contributors
SPDX-License-Identifier: Apache-2.0
-->

# Changelog

## Unreleased

- Recognise a transfer from Bệnh viện A without workflow variables, which Core does not return, and require its basedOn chain to reach the waiting case.
- Match a transfer by the id Bệnh viện A issues for it instead of by patient, so older cases of the same patient no longer make the lookup fail with `core_unavailable`; intake errors keep their own code.
- Show the patient's identity, ongoing conditions and treatment given on referral and transfer intake (health contracts 3.2.0).
- Initial release of Bệnh viện B.
