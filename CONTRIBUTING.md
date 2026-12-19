# Contributing

Thanks for helping improve ReproLab. Keep changes focused on truthful, evidence-based local research workflows.

## Development setup

Follow [the Windows installation guide](docs/INSTALLATION.md), install backend and frontend dependencies, and run both test suites before opening a change.

## Change expectations

- Do not add fabricated metrics, dataset rows, or activity to the application.
- Keep uploaded data local; do not introduce telemetry or external API calls.
- Never add arbitrary code execution or unrestricted filesystem access.
- Preserve original dataset bytes and explain any derived-data behavior.
- Add focused tests for behavior changed and report validation honestly.
- Update the relevant user or API documentation.
- Prefer small, accessible UI changes that work on narrow screens and keyboard navigation.

## Pull requests

Describe the user impact, implementation, tests run, and any limitations. For computational changes, include how the data split, seed, preprocessing, and metric calculation are recorded.
