# Screenshot provenance

The README uses two screenshots captured from a fresh local DevRunbook
instance running the source revision
`8774981d6eb0a7420c3c8c6023a75a454c570478`. Both images were captured in a
1420 × 900 Chromium desktop viewport using the dark theme.

| Image | Application screen |
| --- | --- |
| `playbook-library.png` | Task Library with the 28 bundled playbooks |
| `task-composer.png` | Expert Composer draft pinned to Root-Cause Bug Fix 1.0.0 |

The instance used a disposable PostgreSQL database and a synthetic owner
account. It contained only bundled catalog content. No Git integration or
customer data was used.

To refresh the captures, start an isolated development instance, complete
owner setup with demo data, and select the dark theme and Expert mode.
Open Library first, then open the Root-Cause Bug Fix playbook from Library or
visit `/composer/new?playbook=root-cause-bugfix&version=1.0.0` and create a
draft. Wait for the prompt preview before taking the second screenshot.

`workflow-concept.png` is the earlier conceptual workflow illustration.
