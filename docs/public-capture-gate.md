# Task Collection Boundary

## Accepted product policy

The capture application does not create accounts, store participant identity,
use cookies, or use persistent browser storage. A page session is ephemeral;
closing or refreshing it forgets the participant.

Collection is based on an explicit task context, not identity or a drawing-mode
switch in the sandbox UI:

- **Known tasks** display an exact versioned disclosure. Submitted pointer input
  may be stored and used for training and testing. Instructions prohibit real
  signatures, names, contact details, and other personal information.
- **Playground** is memory-only. It cannot be uploaded or made eligible for
  storage, review, training, or testing.

This policy supersedes the earlier cookie-session and external legal-attestation
design. Deployment still requires ordinary security, retention configuration,
and operational review, but those are implementation requirements rather than
a participant identity or cookie system.

## Versioned task

`apps/capture/src/contracts.ts` defines task schema
`https://stroke.tools/schemas/capture-task/v0.2.0`. A task records its stable ID,
positive revision, active state, logical surface, instructions, prompt assets,
target semantics, bounded completion rules, personal-information restrictions,
data uses, and disclosure version.

`sealCaptureTaskDefinition` hashes canonical JSON with SHA-256 and returns a
copied, recursively frozen definition. `verifyCaptureTaskDefinition` recomputes
the exact identity. The active `pressure-ramp-straight` revision 2 task is:

```text
sha256:a99999c018b4527c7a61eedecbe7952b0592b0fa79515d776789344a8e70ea5c
```

Any content change changes the hash and requires deliberate task revision.

## Disclosure and recording metadata

The collection-disclosure schema is
`https://stroke.tools/schemas/collection-disclosure/v0.1.0`. Version `1.0.0`
states that known-task input is stored and used for training and testing, tells
participants not to provide personal information or a real signature, and is
presented without requiring an acknowledgement checkbox.

Canonical task recordings include `dataUse`:

```text
collectionMode: task
disclosureVersion: 1.0.0
trainingAllowed: true
testingAllowed: true
personalInformation: prohibited
playgroundExcluded: true
```

Recordings with `provenance.origin: public-capture` are invalid unless they also
contain an exact task reference and explicit `dataUse`. Playground recordings
use `provenance.origin: local-playground` and contain neither field.

## Enforced processors

| Processor | Version | Purpose |
| --- | --- | --- |
| `gate.task-collection-readiness` | `0.2.0` | Requires an active task and matching active disclosure; prohibits personal information and excludes playground data |
| `submission.task-training-testing` | `0.1.0` | Creates an immutable payload only from a matching public-task recording with the presented disclosure version |

Readiness options are exact: acknowledgement not required, sandbox excluded,
cookies `none`, and participant identity `not-collected`. Submission provenance
records the recording ID, task ID/revision/hash, disclosure ID/version, and exact
training/testing options. There are no numerical tolerances.

## Remaining deployment work

The capture UI is interactive and prepares validated task payloads, but does not
yet upload them. Remaining work is the Worker API, private R2 storage, D1
metadata, Turnstile, request limits, in-session listing/deletion, administrator
review/export, and explicit corpus promotion. Any temporary authorization token
must remain in page memory and must never be written to a cookie or persistent
browser storage.
