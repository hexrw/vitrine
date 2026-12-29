// Settings, Remote access: the Mac's address to take to a phone (docs/remote.md). The host name
// large to type into the phone's app (which adds https:// itself), the full address under it, Copy,
// and a QR code of the full address, dark on light whatever the theme. Its own chunk: the QR
// generator loads with it, never with the first load.
import { Copy } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { copyText } from '@/features/terminal/clipboard';
import { REMOTE } from '@/lib/glossary-remote';
import { addressQr } from '@/lib/qr-address';
import { addressParts } from '@/lib/remote';

export default function RemoteAddress({ address, login }: { address: string; login: string }) {
  const { host, full } = addressParts(address);
  const qr = useMemo(() => addressQr(full), [full]);
  return (
    <div
      className="grouped-row flex flex-wrap items-start justify-between gap-x-8 gap-y-4 px-3 py-2"
      data-remote-address-block
    >
      <div className="grid min-w-0 flex-[1_1_18rem] content-start gap-2">
        <h3 className="font-medium text-sm">{REMOTE.address}</h3>
        <p className="text-muted-foreground text-sm">{REMOTE.addressHint}</p>
        <p className="select-all break-all font-mono font-semibold text-2xl" data-remote-host>
          {host}
        </p>
        <code
          className="select-all break-all font-mono text-muted-foreground text-xs"
          data-remote-address
        >
          {full}
        </code>
        {login && <p className="text-muted-foreground text-xs">{login}</p>}
        <div className="pt-1">
          <Button variant="outline" size="sm" onClick={() => copyText(full, REMOTE.copiedWhat)}>
            <Copy aria-hidden />
            {REMOTE.copyAddress}
          </Button>
        </div>
      </div>
      <figure className="grid w-[180px] justify-items-center gap-2">
        <svg
          viewBox={`0 0 ${qr.side} ${qr.side}`}
          width={180}
          height={180}
          role="img"
          aria-label={REMOTE.qrLabel(full)}
          shapeRendering="crispEdges"
          className="rounded-md"
          data-remote-qr
        >
          <rect width={qr.side} height={qr.side} className="fill-white" />
          <path d={qr.path} className="fill-black" />
        </svg>
        <figcaption className="text-center text-muted-foreground text-xs">
          {REMOTE.qrCaption}
        </figcaption>
      </figure>
    </div>
  );
}
