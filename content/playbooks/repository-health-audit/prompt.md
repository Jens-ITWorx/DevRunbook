# Repository health audit instructions

Audit **{{ repository.displayName }}** at the selected `{{ inputs.auditDepth }}` depth.

Focus areas supplied by the user: {{ inputs.focusAreas }}.
Excluded paths: {{ inputs.excludedPaths }}.

Use repository-wide reading only where necessary to understand the selected dimensions. Prefer concise evidence references over copying large source fragments. For each finding, state whether it is confirmed, probable or unknown because evidence is unavailable.

Do not implement the recommendations in this task. The final output must be useful as a remediation backlog and should reference the most suitable DevRunbook playbook slug where one exists.
