import { PackageOpen } from 'lucide-react';
import { Card } from '@/components/ui/primitives';
import { missingDeployment } from '@/lib/options/config';

/**
 * What the Earn page renders when the Move package has not been published to
 * this network yet.
 *
 * Deliberately specific about what is missing rather than a generic "coming
 * soon". The options half of SatoshiFlow is configured entirely from the
 * environment, so an operator seeing this screen needs to know which of the
 * four values they have not set — and anyone else deserves to know that the
 * blank page is a deployment state and not a broken one.
 */
export function NotDeployed() {
  const missing = missingDeployment();

  return (
    <Card className="px-6 py-12">
      <div className="mx-auto flex max-w-md flex-col items-center text-center">
        <span
          aria-hidden
          className="bg-surface-2 text-fg-subtle mb-4 flex size-11 items-center justify-center rounded-full"
        >
          <PackageOpen className="size-5" />
        </span>
        <h2 className="text-[16px] font-semibold">Covered calls are not live on this network</h2>
        <p className="text-fg-muted mt-2 text-[13px] leading-5">
          The <span className="text-fg">satoshiflow</span> Move package has not been published to
          the network this build is pointed at, so there is nothing to write against yet. Bridging
          is unaffected.
        </p>

        <div className="border-line bg-well mt-5 w-full rounded-md border p-3 text-left">
          <p className="text-fg-subtle text-[11px] tracking-wide uppercase">Not configured</p>
          <ul className="mt-2 space-y-1">
            {missing.map((item) => (
              <li key={item} className="text-fg-muted flex items-center gap-2 text-[13px]">
                <span aria-hidden className="bg-fg-subtle size-1 rounded-full" />
                {item}
              </li>
            ))}
          </ul>
          <p className="text-fg-subtle mt-3 text-[12px] leading-4">
            Publish with <span className="tnum text-fg-muted">scripts/publish.mjs</span>, then set
            the printed ids in <span className="tnum text-fg-muted">.env.local</span>.
          </p>
        </div>
      </div>
    </Card>
  );
}
