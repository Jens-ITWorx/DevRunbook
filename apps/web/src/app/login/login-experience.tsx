'use client'

import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  LockKeyhole,
  Server,
  ShieldCheck,
} from 'lucide-react'
import Link from 'next/link'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { PublicLocaleControl } from '../../components/presentation/public-locale-control'
import type { SupportedLocale } from '../../components/presentation/presentation-model'
import {
  createSignInRequest,
  postSignIn,
  returnTargetFromSearch,
} from './login-form'

const inputClassName =
  'w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-3 text-sm text-white placeholder:text-white/25 focus:border-lime-300/55 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const loginCopy = {
  en: {
    plane: 'Local control plane',
    selfHosted: 'Self-hosted',
    eyebrow: 'Verified playbooks · private workspace',
    titleBefore: 'Continue with your ',
    titleAccent: 'local',
    titleAfter: ' account.',
    intro:
      'Authentication is handled by this DevRunbook instance. Your password is not an OpenAI credential and is not sent to an external identity provider.',
    sessions: 'Revocable sessions',
    sessionsHelp:
      'The browser receives an HTTP-only, same-site session cookie.',
    identity: 'Instance-owned identity',
    identityHelp:
      'Accounts and workspace access remain under operator control.',
    signIn: 'Sign in',
    formHelp:
      "Use the email and password created by this instance's owner or administrator.",
    email: 'Email address',
    password: 'Password',
    localCredential: 'Local credential',
    passwordNote:
      'Passwords may be pasted from a password manager and are cleared after every attempt.',
    signingIn: 'Signing in…',
    signedIn: 'Signed in · redirecting',
    signingStatus: 'Signing in.',
    signedStatus: 'Signed in. Redirecting.',
    cannot: "Can't sign in?",
    cannotHelp:
      'Ask the instance operator for a single-use reset link. DevRunbook does not assume external email delivery or expose account existence here.',
    genericError:
      'Sign-in could not be completed. Check your credentials or try again later.',
    emailError: 'Enter the local account email address.',
    passwordError: 'Enter the local account password.',
  },
  nl: {
    plane: 'Lokaal beheerplatform',
    selfHosted: 'Zelf gehost',
    eyebrow: 'Gecontroleerde taken · privéwerkruimte',
    titleBefore: 'Ga verder met je ',
    titleAccent: 'lokale',
    titleAfter: ' account.',
    intro:
      'Deze DevRunbook-server verzorgt de aanmelding. Je wachtwoord is geen OpenAI-gegeven en wordt niet naar een externe identiteitsdienst gestuurd.',
    sessions: 'Intrekbare sessies',
    sessionsHelp:
      'De browser ontvangt een beveiligde HTTP-only sessiecookie die alleen voor deze site geldt.',
    identity: 'Beheer op deze server',
    identityHelp:
      'Accounts en toegang tot werkruimtes blijven onder controle van de beheerder.',
    signIn: 'Aanmelden',
    formHelp:
      'Gebruik het e-mailadres en wachtwoord dat de eigenaar of beheerder van deze server heeft aangemaakt.',
    email: 'E-mailadres',
    password: 'Wachtwoord',
    localCredential: 'Lokaal wachtwoord',
    passwordNote:
      'Je mag een wachtwoordbeheerder gebruiken. Het veld wordt na elke poging leeggemaakt.',
    signingIn: 'Aanmelden…',
    signedIn: 'Aangemeld · doorsturen',
    signingStatus: 'Bezig met aanmelden.',
    signedStatus: 'Aangemeld. Je wordt doorgestuurd.',
    cannot: 'Lukt aanmelden niet?',
    cannotHelp:
      'Vraag de beheerder van deze server om een eenmalige herstellink. DevRunbook verstuurt niet automatisch e-mail en onthult hier niet of een account bestaat.',
    genericError:
      'Aanmelden is niet gelukt. Controleer je gegevens of probeer het later opnieuw.',
    emailError: 'Vul het e-mailadres van je lokale account in.',
    passwordError: 'Vul het wachtwoord van je lokale account in.',
  },
} as const

export function LoginExperience({
  locale,
}: {
  readonly locale: SupportedLocale
}) {
  const copy = loginCopy[locale]
  const [returnTarget, setReturnTarget] = useState('/start')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [authenticated, setAuthenticated] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setReturnTarget(
      returnTargetFromSearch(window.location.search, window.location.origin),
    )
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    const form = event.currentTarget
    try {
      await postSignIn(createSignInRequest(new FormData(form)))
      setAuthenticated(true)
      window.location.assign(returnTarget)
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : ''
      setError(
        locale === 'nl' && message === loginCopy.en.emailError
          ? copy.emailError
          : locale === 'nl' && message === loginCopy.en.passwordError
            ? copy.passwordError
            : copy.genericError,
      )
      requestAnimationFrame(() => errorRef.current?.focus())
    } finally {
      const password = form.elements.namedItem('password')
      if (password instanceof HTMLInputElement) password.value = ''
      setSubmitting(false)
    }
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-[1680px] px-4 py-5 sm:px-7 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:px-12">
      <section className="order-2 flex flex-col border-t border-white/10 pt-10 pb-10 lg:order-1 lg:min-h-0 lg:border-t-0 lg:border-r lg:pr-12 lg:pt-0 lg:pb-8">
        <header className="hidden items-center justify-between gap-4 lg:flex">
          <Link href="/" className="flex items-center gap-3 no-underline">
            <span className="grid size-9 place-items-center rounded-xl bg-lime-300 text-black">
              <ShieldCheck aria-hidden="true" size={20} />
            </span>
            <span>
              <span className="block text-sm font-semibold">DevRunbook</span>
              <span className="block text-xs uppercase tracking-[0.16em] text-white/68">
                {copy.plane}
              </span>
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <span className="hidden rounded-full border border-white/20 px-3 py-2 text-xs text-white/75 sm:inline-flex">
              {copy.selfHosted}
            </span>
            <PublicLocaleControl locale={locale} />
          </div>
        </header>

        <div className="my-auto pt-14 lg:pt-20">
          <p className="text-xs uppercase tracking-[0.2em] text-lime-300/80">
            {copy.eyebrow}
          </p>
          <h1 className="mt-4 max-w-2xl text-4xl font-medium leading-[1.02] tracking-[-0.04em] sm:text-6xl">
            {copy.titleBefore}
            <span className="text-lime-300">{copy.titleAccent}</span>
            {copy.titleAfter}
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-8 text-white/78 sm:text-lg">
            {copy.intro}
          </p>

          <div className="mt-9 grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
            <div className="rounded-2xl border border-white/9 bg-white/[0.035] p-4">
              <LockKeyhole
                aria-hidden="true"
                size={18}
                className="text-lime-300"
              />
              <p className="mt-3 text-sm font-medium">{copy.sessions}</p>
              <p className="mt-1 text-sm leading-6 text-white/72">
                {copy.sessionsHelp}
              </p>
            </div>
            <div className="rounded-2xl border border-white/9 bg-white/[0.035] p-4">
              <Server aria-hidden="true" size={18} className="text-lime-300" />
              <p className="mt-3 text-sm font-medium">{copy.identity}</p>
              <p className="mt-1 text-sm leading-6 text-white/72">
                {copy.identityHelp}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="order-1 flex items-center py-5 pb-10 lg:order-2 lg:py-8 lg:pl-4">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <Link href="/" className="flex items-center gap-3 no-underline">
              <span className="grid size-9 place-items-center rounded-xl bg-lime-300 text-black">
                <ShieldCheck aria-hidden="true" size={20} />
              </span>
              <span className="text-sm font-semibold">DevRunbook</span>
            </Link>
            <PublicLocaleControl locale={locale} />
          </div>
          <span className="grid size-11 place-items-center rounded-2xl border border-lime-300/20 bg-lime-300/10 text-lime-300">
            <KeyRound aria-hidden="true" size={20} />
          </span>
          <h2 className="mt-6 text-3xl font-medium tracking-tight">
            {copy.signIn}
          </h2>
          <p className="mt-2 text-base leading-7 text-white/75">
            {copy.formHelp}
          </p>

          <form ref={formRef} onSubmit={submit} className="mt-8 space-y-5">
            <div>
              <label
                htmlFor="email"
                className="text-sm font-medium text-white/88"
              >
                {copy.email}
              </label>
              <input
                id="email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoFocus
                required
                disabled={submitting || authenticated}
                className={`${inputClassName} mt-2`}
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-4">
                <label
                  htmlFor="password"
                  className="text-sm font-medium text-white/88"
                >
                  {copy.password}
                </label>
                <span className="text-sm text-white/65">
                  {copy.localCredential}
                </span>
              </div>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                minLength={12}
                maxLength={128}
                required
                disabled={submitting || authenticated}
                aria-describedby="password-note"
                className={`${inputClassName} mt-2`}
              />
              <p
                id="password-note"
                className="mt-2 text-sm leading-6 text-white/68"
              >
                {copy.passwordNote}
              </p>
            </div>

            <div
              ref={errorRef}
              tabIndex={-1}
              role={error ? 'alert' : undefined}
              aria-live="assertive"
              className={
                error
                  ? 'rounded-2xl border border-red-300/20 bg-red-300/[0.07] p-4 text-sm leading-6 text-red-100'
                  : 'sr-only'
              }
            >
              {error}
            </div>

            <div aria-live="polite" role="status" className="sr-only">
              {submitting ? copy.signingStatus : ''}
              {authenticated ? copy.signedStatus : ''}
            </div>

            <button
              type="submit"
              disabled={submitting || authenticated}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-5 py-3.5 text-sm font-semibold text-black disabled:cursor-wait disabled:opacity-60"
            >
              {authenticated
                ? copy.signedIn
                : submitting
                  ? copy.signingIn
                  : copy.signIn}
              {!submitting && !authenticated && (
                <ArrowRight aria-hidden="true" size={16} />
              )}
              {authenticated && <CheckCircle2 aria-hidden="true" size={16} />}
            </button>
          </form>

          <div className="mt-7 rounded-2xl border border-white/9 bg-black/20 p-4">
            <p className="text-sm font-semibold text-white/88">{copy.cannot}</p>
            <p className="mt-1 text-sm leading-6 text-white/70">
              {copy.cannotHelp}
            </p>
          </div>
        </div>
      </section>
    </main>
  )
}
