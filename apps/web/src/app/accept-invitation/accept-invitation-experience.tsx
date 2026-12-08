'use client'

import { ArrowRight, CheckCircle2, ShieldCheck, UserPlus } from 'lucide-react'
import Link from 'next/link'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { PublicLocaleControl } from '../../components/presentation/public-locale-control'
import type { SupportedLocale } from '../../components/presentation/presentation-model'

const tokenPattern = /^[A-Za-z0-9_-]{32,512}$/u
const inputClassName =
  'mt-2 w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-3 text-sm text-white focus:border-lime-300/55 focus:outline-none disabled:opacity-50'

const invitationCopy = {
  en: {
    invalid: 'This invitation is invalid, expired, or already used.',
    validation:
      'Check your name and matching password of at least 12 characters.',
    eyebrow: 'Private self-hosted access',
    titleBefore: "Join your team's ",
    titleAccent: 'control plane',
    titleAfter: '.',
    intro:
      'The link is single-use and bound to your assigned instance role and optional workspace membership. Your password remains local to this instance.',
    created: 'Account created',
    accept: 'Accept invitation',
    continue: 'Continue to sign in',
    displayName: 'Display name',
    password: 'Password',
    confirm: 'Confirm password',
    creating: 'Creating account…',
    create: 'Create local account',
  },
  nl: {
    invalid: 'Deze uitnodiging is ongeldig, verlopen of al gebruikt.',
    validation:
      'Controleer je naam en vul tweemaal hetzelfde wachtwoord van minstens 12 tekens in.',
    eyebrow: 'Privétoegang tot je eigen server',
    titleBefore: 'Word lid van het ',
    titleAccent: 'beheerplatform',
    titleAfter: ' van je team.',
    intro:
      'De link werkt één keer en is gekoppeld aan je toegewezen rol en eventuele werkruimte. Je wachtwoord blijft op deze DevRunbook-server.',
    created: 'Account aangemaakt',
    accept: 'Uitnodiging aanvaarden',
    continue: 'Verder naar aanmelden',
    displayName: 'Weergavenaam',
    password: 'Wachtwoord',
    confirm: 'Wachtwoord bevestigen',
    creating: 'Account aanmaken…',
    create: 'Lokaal account aanmaken',
  },
} as const

export function AcceptInvitationExperience({
  locale,
}: {
  readonly locale: SupportedLocale
}) {
  const copy = invitationCopy[locale]
  const [token, setToken] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const errorRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const candidate = new URLSearchParams(window.location.hash.slice(1)).get(
      'token',
    )
    setToken(candidate && tokenPattern.test(candidate) ? candidate : null)
    window.history.replaceState(null, '', '/accept-invitation')
    if (!candidate || !tokenPattern.test(candidate)) {
      setError(copy.invalid)
    }
  }, [copy.invalid])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const displayName = data.get('displayName')
    const password = data.get('password')
    const passwordConfirmation = data.get('passwordConfirmation')
    if (
      !token ||
      typeof displayName !== 'string' ||
      !displayName.trim() ||
      typeof password !== 'string' ||
      password.length < 12 ||
      passwordConfirmation !== password
    ) {
      setError(copy.validation)
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const response = await fetch('/api/v1/auth/invitations/accept', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token,
          displayName: displayName.trim(),
          password,
          passwordConfirmation,
        }),
      })
      if (!response.ok) throw new Error('failed')
      setCompleted(true)
      setToken(null)
    } catch {
      setError(copy.invalid)
      requestAnimationFrame(() => errorRef.current?.focus())
    } finally {
      for (const name of ['password', 'passwordConfirmation']) {
        const input = form.elements.namedItem(name)
        if (input instanceof HTMLInputElement) input.value = ''
      }
      setSubmitting(false)
    }
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-6xl items-center gap-12 px-5 py-10 lg:grid-cols-2 lg:px-10">
      <section className="order-2 lg:order-1">
        <div className="hidden items-center justify-between gap-4 lg:flex">
          <Link
            href="/"
            className="inline-flex items-center gap-3 no-underline"
          >
            <span className="grid size-10 place-items-center rounded-xl bg-lime-300 text-black">
              <ShieldCheck aria-hidden="true" size={21} />
            </span>
            <span className="font-semibold">DevRunbook</span>
          </Link>
          <PublicLocaleControl locale={locale} />
        </div>
        <p className="mt-16 text-xs uppercase tracking-[0.2em] text-lime-300/80">
          {copy.eyebrow}
        </p>
        <h1 className="mt-4 text-5xl font-medium tracking-[-0.04em] sm:text-6xl">
          {copy.titleBefore}
          <span className="text-lime-300">{copy.titleAccent}</span>
          {copy.titleAfter}
        </h1>
        <p className="mt-6 max-w-xl leading-7 text-white/52">{copy.intro}</p>
      </section>

      <section className="order-1 mx-auto w-full max-w-md rounded-3xl border border-white/10 bg-white/[0.035] p-6 sm:p-8 lg:order-2">
        <div className="mb-8 flex items-center justify-between lg:hidden">
          <Link href="/" className="flex items-center gap-3 no-underline">
            <span className="grid size-9 place-items-center rounded-xl bg-lime-300 text-black">
              <ShieldCheck aria-hidden="true" size={20} />
            </span>
            <span className="text-sm font-semibold">DevRunbook</span>
          </Link>
          <PublicLocaleControl locale={locale} />
        </div>
        <span className="grid size-11 place-items-center rounded-2xl bg-lime-300/10 text-lime-300">
          {completed ? (
            <CheckCircle2 aria-hidden="true" />
          ) : (
            <UserPlus aria-hidden="true" />
          )}
        </span>
        <h2 className="mt-6 text-3xl font-medium">
          {completed ? copy.created : copy.accept}
        </h2>
        {completed ? (
          <Link
            href="/login"
            className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-5 py-3.5 font-semibold text-black no-underline"
          >
            {copy.continue} <ArrowRight aria-hidden="true" size={17} />
          </Link>
        ) : (
          <form onSubmit={submit} className="mt-8 space-y-5">
            <label className="block text-sm font-medium">
              {copy.displayName}
              <input
                name="displayName"
                autoComplete="name"
                maxLength={120}
                required
                className={inputClassName}
              />
            </label>
            <label className="block text-sm font-medium">
              {copy.password}
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                className={inputClassName}
              />
            </label>
            <label className="block text-sm font-medium">
              {copy.confirm}
              <input
                name="passwordConfirmation"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                className={inputClassName}
              />
            </label>
            <div
              ref={errorRef}
              tabIndex={-1}
              role={error ? 'alert' : undefined}
              className={
                error
                  ? 'rounded-xl border border-red-300/20 bg-red-300/[0.07] p-4 text-sm text-red-100'
                  : 'sr-only'
              }
            >
              {error}
            </div>
            <button
              disabled={!token || submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-5 py-3.5 font-semibold text-black disabled:opacity-50"
            >
              {submitting ? copy.creating : copy.create}
              {!submitting && <ArrowRight aria-hidden="true" size={17} />}
            </button>
          </form>
        )}
      </section>
    </main>
  )
}
