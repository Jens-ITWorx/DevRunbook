# Production readiness audit instructions

Release candidate: {{ inputs.releaseCandidate }}.
Risk tolerance: {{ inputs.riskTolerance }}.
Required dimensions: {{ inputs.requiredDimensions }}.

Target environment:

{{ inputs.targetEnvironment }}

Use an explicit gate matrix. A command documented in the repository is not evidence that it currently passes. Run only safe checks available in the assessment environment and mark all others Not run. Produce a clear release decision and a sequenced remediation plan suitable for separate implementation playbooks.
