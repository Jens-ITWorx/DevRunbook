'use client'

import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react'
import Link from 'next/link'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { PublicLocaleControl } from '../../components/presentation/public-locale-control'
import type { SupportedLocale } from '../../components/presentation/presentation-model'

import {
  createPasswordResetRequest,
  genericPasswordResetFailure,
  postPasswordReset,
  tokenFromFragment,
} from './reset-password-form'

const inputClassName =
  'w-full rounded-xl border border-white/12 bg-black/30 px-3.5 py-3 text-sm text-white placeholder:text-white/25 focus:border-lime-300/55 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const resetCopy = {
  en: {
    generic: genericPasswordResetFailure,
    plane: 'Local control plane',
    recovery: 'Single-use recovery',
    eyebrow: 'Local identity · operator-issued link',
    titleBefore: 'Restore access without exposing your ',
    titleAccent: 'credential',
    titleAfter: '.',
    intro:
      'Your new password is hashed by this DevRunbook instance. The reset link is single-use, expires quickly, and revokes existing sessions after a successful change.',
    token: 'Single-use token',
    tokenHelp:
      'Invalid, expired, and replayed links receive the same safe response.',
    sessions: 'Session rotation',
    sessionsHelp:
      'Existing browser sessions are revoked when the reset succeeds.',
    updated: 'Password updated',
    choose: 'Choose a new password',
    updatedHelp:
      'Your previous sessions were revoked. Sign in again with the new local credential.',
    chooseHelp:
      'Use 12–128 characters. Password-manager paste is supported and both fields clear after every attempt.',
    updatingStatus: 'Updating password.',
    updatedStatus: 'Password updated. Existing sessions revoked.',
    continue: 'Continue to sign in',
    newPassword: 'New password',
    passwordNote:
      'No composition rules are imposed. A long unique password from a password manager is recommended.',
    confirm: 'Confirm new password',
    updating: 'Updating password…',
    update: 'Update password',
    another:
      'Need another link? Contact the instance operator. This screen does not reveal whether an account exists.',
    min: 'Choose a password containing at least 12 characters.',
    max: 'The new password cannot exceed 128 characters.',
    mismatch: 'The password confirmation does not match.',
  },
  nl: {
    generic:
      'Deze herstellink is ongeldig, verlopen of al gebruikt. Vraag de beheerder om een nieuwe link.',
    plane: 'Lokaal beheerplatform',
    recovery: 'Eenmalig herstel',
    eyebrow: 'Lokaal account · link van de beheerder',
    titleBefore: 'Herstel je toegang zonder je ',
    titleAccent: 'wachtwoord',
    titleAfter: ' prijs te geven.',
    intro:
      'Deze DevRunbook-server versleutelt je nieuwe wachtwoord. De link werkt één keer, verloopt snel en trekt bestaande sessies in na een geslaagde wijziging.',
    token: 'Eenmalige link',
    tokenHelp:
      'Ongeldige, verlopen en hergebruikte links krijgen dezelfde veilige reactie.',
    sessions: 'Sessies vernieuwen',
    sessionsHelp:
      'Bestaande browsersessies worden ingetrokken zodra het herstel slaagt.',
    updated: 'Wachtwoord bijgewerkt',
    choose: 'Kies een nieuw wachtwoord',
    updatedHelp:
      'Je vorige sessies zijn ingetrokken. Meld je opnieuw aan met het nieuwe lokale wachtwoord.',
    chooseHelp:
      'Gebruik 12–128 tekens. Plakken vanuit een wachtwoordbeheerder werkt; beide velden worden na elke poging leeggemaakt.',
    updatingStatus: 'Wachtwoord bijwerken.',
    updatedStatus: 'Wachtwoord bijgewerkt. Bestaande sessies zijn ingetrokken.',
    continue: 'Verder naar aanmelden',
    newPassword: 'Nieuw wachtwoord',
    passwordNote:
      'Er zijn geen verplichte tekencombinaties. Een lang, uniek wachtwoord uit een wachtwoordbeheerder is aanbevolen.',
    confirm: 'Nieuw wachtwoord bevestigen',
    updating: 'Wachtwoord bijwerken…',
    update: 'Wachtwoord bijwerken',
    another:
      'Nog een link nodig? Neem contact op met de beheerder. Dit scherm onthult niet of een account bestaat.',
    min: 'Kies een wachtwoord van minstens 12 tekens.',
    max: 'Het nieuwe wachtwoord mag niet langer zijn dan 128 tekens.',
    mismatch: 'De twee wachtwoorden komen niet overeen.',
  },
} as const

export function ResetPasswordExperience({
  locale,
}: {
  readonly locale: SupportedLocale
}) {
  const copy = resetCopy[locale]
  const [token, setToken] = useState<string | null>(null)
  const [tokenRead, setTokenRead] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const successRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const candidate = tokenFromFragment(window.location.hash)
    setToken(candidate)
    setTokenRead(true)
    window.history.replaceState(null, '', '/reset-password')
    if (!candidate) {
      setError(copy.generic)
      requestAnimationFrame(() => errorRef.current?.focus())
    }
  }, [copy.generic])

  useEffect(() => {
    if (completed) {
      requestAnimationFrame(() => successRef.current?.focus())
    }
  }, [completed])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    const form = event.currentTarget
    try {
      await postPasswordReset(
        createPasswordResetRequest(token, new FormData(form)),
      )
      setCompleted(true)
      setToken(null)
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : ''
      setError(
        locale === 'nl' && message === resetCopy.en.min
          ? copy.min
          : locale === 'nl' && message === resetCopy.en.max
            ? copy.max
            : locale === 'nl' && message === resetCopy.en.mismatch
              ? copy.mismatch
              : copy.generic,
      )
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
    <main className="mx-auto grid min-h-screen max-w-[1400px] px-4 py-5 sm:px-7 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12 lg:px-10">
      <section className="order-2 flex flex-col border-t border-white/10 pt-10 pb-10 lg:order-1 lg:min-h-0 lg:border-t-0 lg:border-r lg:pr-12 lg:pt-0 lg:pb-8">
        <header className="hidden items-center justify-between gap-4 lg:flex">
          <Link href="/" className="flex items-center gap-3 no-underline">
            <span className="grid size-9 place-items-center rounded-xl bg-lime-300 text-black">
              <ShieldCheck aria-hidden="true" size={20} />
            </span>
            <span>
              <span className="block text-sm font-semibold">DevRunbook</span>
              <span className="block text-[10px] uppercase tracking-[0.18em] text-white/40">
                {copy.plane}
              </span>
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <span className="hidden rounded-full border border-white/10 px-3 py-1.5 text-[11px] text-white/55 sm:inline-flex">
              {copy.recovery}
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
          <p className="mt-6 max-w-xl text-sm leading-7 text-white/52 sm:text-base">
            {copy.intro}
          </p>

          <div className="mt-9 grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
            <div className="rounded-2xl border border-white/9 bg-white/[0.035] p-4">
              <KeyRound
                aria-hidden="true"
                size={18}
                className="text-lime-300"
              />
              <p className="mt-3 text-sm font-medium">{copy.token}</p>
              <p className="mt-1 text-xs leading-5 text-white/40">
                {copy.tokenHelp}
              </p>
            </div>
            <div className="rounded-2xl border border-white/9 bg-white/[0.035] p-4">
              <LockKeyhole
                aria-hidden="true"
                size={18}
                className="text-lime-300"
              />
              <p className="mt-3 text-sm font-medium">{copy.sessions}</p>
              <p className="mt-1 text-xs leading-5 text-white/40">
                {copy.sessionsHelp}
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
            {completed ? (
              <CheckCircle2 aria-hidden="true" size={20} />
            ) : (
              <KeyRound aria-hidden="true" size={20} />
            )}
          </span>
          <h2
            ref={successRef}
            tabIndex={completed ? -1 : undefined}
            className="mt-6 text-3xl font-medium tracking-tight"
          >
            {completed ? copy.updated : copy.choose}
          </h2>
          <p className="mt-2 text-sm leading-6 text-white/48">
            {completed ? copy.updatedHelp : copy.chooseHelp}
          </p>

          <div aria-live="polite" role="status" className="sr-only">
            {submitting ? copy.updatingStatus : ''}
            {completed ? copy.updatedStatus : ''}
          </div>

          {completed ? (
            <Link
              href="/login"
              className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-5 py-3.5 text-sm font-semibold text-black no-underline"
            >
              {copy.continue} <ArrowRight aria-hidden="true" size={16} />
            </Link>
          ) : (
            <form onSubmit={submit} className="mt-8 space-y-5">
              <div>
                <label
                  htmlFor="password"
                  className="text-sm font-medium text-white/88"
                >
                  {copy.newPassword}
                </label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                  autoFocus
                  disabled={!tokenRead || !token || submitting}
                  aria-describedby="password-note"
                  className={`${inputClassName} mt-2`}
                />
                <p
                  id="password-note"
                  className="mt-2 text-xs leading-5 text-white/38"
                >
                  {copy.passwordNote}
                </p>
              </div>
              <div>
                <label
                  htmlFor="passwordConfirmation"
                  className="text-sm font-medium text-white/88"
                >
                  {copy.confirm}
                </label>
                <input
                  id="passwordConfirmation"
                  name="passwordConfirmation"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                  disabled={!tokenRead || !token || submitting}
                  className={`${inputClassName} mt-2`}
                />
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
              <button
                type="submit"
                disabled={!tokenRead || !token || submitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-5 py-3.5 text-sm font-semibold text-black disabled:cursor-wait disabled:opacity-60"
              >
                {submitting ? copy.updating : copy.update}
                {!submitting && <ArrowRight aria-hidden="true" size={16} />}
              </button>
            </form>
          )}

          {!completed && (
            <p className="mt-7 text-center text-xs leading-5 text-white/38">
              {copy.another}
            </p>
          )}
        </div>
      </section>
    </main>
  )
}
