import Link from 'next/link'
import { cookies, headers } from 'next/headers'

import { detectLocale } from '../../components/presentation/presentation-model'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'

export default async function MorePage() {
  await resolveAuthenticatedPageContext('/more')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const nl = locale === 'nl'
  const destinations = [
    [
      '/library',
      nl ? 'Taakbibliotheek' : 'Task library',
      nl ? 'Zoek gecontroleerde taken.' : 'Find governed tasks.',
    ],
    [
      '/collections',
      nl ? 'Verzamelingen' : 'Collections',
      nl ? 'Groepeer je bewaarde taken.' : 'Group your saved tasks.',
    ],
    [
      '/prompt-lab',
      'Prompt Lab',
      nl ? 'Beheer eigen taakpakketten.' : 'Manage private task packages.',
    ],
  ] as const
  return (
    <div className="drb-content">
      <header className="drb-page-header">
        <div>
          <p className="drb-eyebrow">{nl ? 'Meer' : 'More'}</p>
          <h1>{nl ? 'Meer hulpmiddelen' : 'More tools'}</h1>
        </div>
      </header>
      <div className="drb-stack">
        {destinations.map(([href, title, description]) => (
          <section className="drb-panel" key={href}>
            <h2>
              <Link href={href}>{title}</Link>
            </h2>
            <p>{description}</p>
          </section>
        ))}
      </div>
    </div>
  )
}
