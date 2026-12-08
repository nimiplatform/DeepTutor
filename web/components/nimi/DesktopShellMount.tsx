'use client';

import { useEffect } from 'react';
import type { NimiShellBootstrap } from '@nimiplatform/app-shell';

function resolveProjectedDesktopBootstrap(): NimiShellBootstrap {
  const fromDefine =
    typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined'
      ? __NIMI_APP_SHELL_BOOTSTRAP__
      : undefined;
  if (fromDefine) {
    return { ...fromDefine, carrier: fromDefine.carrier ?? 'native' };
  }
  const rawEnv = process.env.NEXT_PUBLIC_NIMI_SHELL_BOOTSTRAP;
  if (rawEnv) {
    const parsed = JSON.parse(rawEnv) as NimiShellBootstrap;
    return { ...parsed, carrier: parsed.carrier ?? 'native' };
  }
  throw new Error(
    'Missing build-time __NIMI_APP_SHELL_BOOTSTRAP__ projected from nimi.app.yaml.',
  );
}

export default function DesktopShellMount() {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!document.getElementById('nimi-shell-bootstrap')) {
      const script = document.createElement('script');
      script.type = 'application/json';
      script.id = 'nimi-shell-bootstrap';
      script.textContent = JSON.stringify(resolveProjectedDesktopBootstrap());
      document.head.appendChild(script);
    }
    let cancelled = false;
    void import('../../../desktop/nimi-shell-runtime').then(({ mountDesktopNimiShell }) => {
      if (!cancelled) {
        mountDesktopNimiShell(document);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
