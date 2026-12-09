import { SectionWrapper } from './shared/SectionWrapper';
import { SectionHeading, StatusStrip, Evidence } from './shared/Proof';
import { IntakeForm } from './IntakeForm';

/**
 * The last section, and the site's general contact point: business inquiries,
 * partnerships, prospective customers, technology questions — and mainnet
 * updates as one reason among them, not the headline. The form is a plain
 * email relay — it makes no encryption claim, and its copy must never drift
 * back into one.
 *
 * The page closes on the same status strip it opened with, verbatim. If the
 * strip ever reads differently in the two places, one of them is lying.
 */
export function StayInTouchSection() {
  return (
    <SectionWrapper id="stay-in-touch" className="bg-loggie-void">
      <div className="grid lg:grid-cols-2 gap-12 lg:gap-16 items-start">
        <div>
          <SectionHeading eyebrow="CONNECT">Let's connect.</SectionHeading>

          <p className="mt-6 text-lg text-gray-300 leading-relaxed max-w-2xl">
            Interested in Loggie for your work, exploring a partnership, curious about the
            technology — or just want to hear when mainnet opens? One field: your email.
            Everything else is optional.
          </p>

          <p className="mt-5 text-base text-gray-400 leading-relaxed max-w-2xl">
            What you type here is sent to our inbox by email, over an encrypted connection, and we
            store nothing on this site — no database, no list, no analytics event. We read it and
            reply if you asked us something. That's the whole machine.
          </p>

          <Evidence>
            functions/api/contact.ts forwards one email and stores nothing · no submission database
            on this path · visitor IPs are salted, SHA-256 hashed and used only as a transient
            rate-limit counter
          </Evidence>
        </div>

        <div>
          <IntakeForm />
          <StatusStrip className="mt-8" />
        </div>
      </div>
    </SectionWrapper>
  );
}
