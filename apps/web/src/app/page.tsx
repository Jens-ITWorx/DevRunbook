import { ArrowUpRight, CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { PublicLocaleControl } from '../components/presentation/public-locale-control'
import { localizedTask } from '../components/start/quick-start-copy'
import { getBuiltInPlaybooks } from '../lib/built-in-playbooks'
import { resolvePublicLocale } from '../server/public-locale'

export const dynamic = 'force-dynamic'

const homeCopy = {
  en: {
    primary: 'Primary',
    plane: 'Control plane',
    badge: 'Self-hosted · verified',
    eyebrow: 'Verified playbooks for agentic development',
    titleBefore: 'Turn intent into a ',
    titleAccent: 'verifiable',
    titleAfter: ' change contract.',
    intro:
      'Describe your development task and receive a safe, verifiable Codex assignment grounded in your project.',
    start: 'Start a task',
    builtIns: 'built-ins · no Gitea required',
    guarantees: 'View technical guarantees',
    guaranteesRows: [
      ['Specification contracts', '9 schemas · 28 golden fixtures'],
      ['Content boundary', '28 executable P0 packages'],
      ['Output guarantee', 'SHA-256 immutable snapshots'],
      ['Execution boundary', 'No arbitrary code execution'],
    ] as const,
    catalog: 'Built-in catalog',
    foundation: 'Foundation playbooks',
    packages: 'Canonical YAML + Markdown packages',
    category: (value: string) => value,
    lifecycle: (value: string) => value,
  },
  nl: {
    primary: 'Hoofdnavigatie',
    plane: 'Beheerplatform',
    badge: 'Zelf gehost · gecontroleerd',
    eyebrow: 'Gecontroleerde taken voor veilige softwarewijzigingen',
    titleBefore: 'Zet je bedoeling om in een ',
    titleAccent: 'controleerbare',
    titleAfter: ' wijzigingsopdracht.',
    intro:
      'Beschrijf wat je aan je project wilt veranderen. DevRunbook maakt er een veilige, controleerbare Codex-opdracht van met de juiste projectcontext.',
    start: 'Een taak starten',
    builtIns: 'ingebouwde taken · Gitea niet vereist',
    guarantees: 'Technische garanties bekijken',
    guaranteesRows: [
      ['Vaste specificaties', '9 schema’s · 28 referentievoorbeelden'],
      ['Gecontroleerde inhoud', '28 uitvoerbare P0-pakketten'],
      ['Onveranderlijke uitvoer', 'SHA-256-snapshots'],
      ['Veilige grens', 'Geen willekeurige code-uitvoering'],
    ] as const,
    catalog: 'Ingebouwde catalogus',
    foundation: 'Basistaken',
    packages: 'Canonieke YAML- en Markdown-pakketten',
    category: (value: string) =>
      ({
        development: 'Ontwikkeling',
        quality: 'Kwaliteit',
        security: 'Beveiliging',
        documentation: 'Documentatie',
      })[value.toLowerCase()] ?? value,
    lifecycle: (value: string) =>
      ({ stable: 'Stabiel', draft: 'Concept', deprecated: 'Verouderd' })[
        value.toLowerCase()
      ] ?? value,
  },
} as const

export default async function HomePage() {
  const [playbooks, locale] = await Promise.all([
    getBuiltInPlaybooks(),
    resolvePublicLocale(),
  ])
  const copy = homeCopy[locale]
  const featured = playbooks.slice(0, 6)

  return (
    <main className="mx-auto min-h-screen max-w-[1760px] px-5 py-5 sm:px-8 lg:px-12">
      <nav
        aria-label={copy.primary}
        className="flex items-center justify-between border-b border-white/10 pb-5"
      >
        <Link
          href="/"
          className="flex min-h-11 items-center gap-3 no-underline"
        >
          <span className="grid size-9 place-items-center rounded-xl bg-lime-300 text-black">
            <ShieldCheck aria-hidden="true" size={20} />
          </span>
          <span>
            <span className="block text-[15px] font-semibold tracking-tight">
              DevRunbook
            </span>
            <span className="block text-xs uppercase tracking-[0.16em] text-white/70">
              {copy.plane}
            </span>
          </span>
        </Link>
        <div className="flex items-center gap-2">
          <Link
            href="/setup"
            className="hidden min-h-11 items-center rounded-full border border-lime-300/25 bg-lime-300/10 px-3 py-1.5 text-xs text-lime-200 no-underline sm:inline-flex"
          >
            {copy.badge}
          </Link>
          <PublicLocaleControl locale={locale} />
        </div>
      </nav>

      <section className="grid gap-8 py-10 sm:py-14 lg:grid-cols-[1.25fr_0.75fr] lg:gap-10 lg:py-20">
        <div>
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/[0.07] px-3 py-2 text-sm text-white/85">
            <Sparkles aria-hidden="true" size={14} className="text-lime-300" />
            {copy.eyebrow}
          </div>
          <h1 className="max-w-4xl text-[2.65rem] font-medium leading-[0.98] tracking-[-0.045em] min-[440px]:text-5xl sm:text-7xl">
            {copy.titleBefore}
            <span className="text-lime-300">{copy.titleAccent}</span>
            {copy.titleAfter}
          </h1>
          <p className="mt-7 max-w-3xl text-lg leading-8 text-white/80 sm:text-xl">
            {copy.intro}
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link
              href="/start"
              className="inline-flex items-center gap-2 rounded-xl bg-lime-300 px-5 py-3 text-sm font-semibold !text-black no-underline"
            >
              {copy.start} <ArrowUpRight aria-hidden="true" size={17} />
            </Link>
            <span className="inline-flex items-center px-1 py-3 text-sm text-white/72">
              {playbooks.length} {copy.builtIns}
            </span>
          </div>
        </div>

        <aside className="self-start rounded-2xl border border-white/20 bg-white/[0.045] px-5 shadow-xl shadow-black/20 sm:px-6">
          <details className="group">
            <summary className="flex min-h-16 cursor-pointer items-center text-sm font-semibold tracking-wide text-white/85 marker:text-lime-300">
              {copy.guarantees}
            </summary>
            <div className="mt-6 space-y-5">
              {copy.guaranteesRows.map(([label, value]) => (
                <div
                  key={label}
                  className="flex gap-3 border-b border-white/8 pb-5 last:border-0 last:pb-0"
                >
                  <CheckCircle2
                    aria-hidden="true"
                    size={18}
                    className="mt-0.5 shrink-0 text-lime-300"
                  />
                  <div>
                    <p className="text-sm text-white/88">{label}</p>
                    <p className="mt-1 text-sm text-white/72">{value}</p>
                  </div>
                </div>
              ))}
            </div>
          </details>
        </aside>
      </section>

      <section aria-labelledby="featured-heading" className="pb-16">
        <div className="mb-5 flex items-end justify-between gap-6">
          <div>
            <p className="text-sm uppercase tracking-[0.16em] text-white/75">
              {copy.catalog}
            </p>
            <h2
              id="featured-heading"
              className="mt-2 text-2xl font-medium tracking-tight"
            >
              {copy.foundation}
            </h2>
          </div>
          <p className="hidden text-base text-white/75 sm:block">
            {copy.packages}
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {featured.map((playbook) => {
            const localized = localizedTask(locale, {
              slug: playbook.slug,
              title: playbook.title,
              description: playbook.summary,
            })
            return (
              <Link
                key={playbook.slug}
                href={`/playbooks/${playbook.slug}`}
                className="rounded-2xl border border-white/9 bg-white/[0.035] p-5 no-underline transition hover:-translate-y-0.5 hover:border-lime-300/30 hover:bg-white/[0.055]"
              >
                <div className="flex items-center justify-between gap-4 text-xs uppercase tracking-[0.12em] text-white/72">
                  <span>{copy.category(playbook.category)}</span>
                  <span className="rounded-full border border-white/10 px-2 py-1">
                    {playbook.riskTier}
                  </span>
                </div>
                <h3 className="mt-5 text-lg font-medium tracking-tight">
                  {localized.title}
                </h3>
                <p className="mt-3 line-clamp-3 text-base leading-7 text-white/80">
                  {localized.description}
                </p>
                <div className="mt-6 flex items-center justify-between text-sm text-white/70">
                  <span>{copy.lifecycle(playbook.lifecycle)}</span>
                  <span className="font-mono">v{playbook.version}</span>
                </div>
              </Link>
            )
          })}
        </div>
      </section>
    </main>
  )
}
