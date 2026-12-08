# Repository cleanup instructions

Selected cleanup areas: {{ inputs.cleanupAreas }}.
Aggressiveness: {{ inputs.aggressiveness }}.
Additional protected paths: {{ inputs.protectedPaths }}.

Use conservative evidence by default. Search references, build manifests, CI configuration, documentation, runtime loading patterns and external entry points before removal. Dynamic loading or deployment scripts should be treated as uncertainty, not proof of non-use.

Apply cleanup in coherent batches. Do not hide behavior changes inside a hygiene task.
