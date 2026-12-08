'use client';

import { useEffect } from 'react';

const DESKTOP_BOOTSTRAP = {
  appId: 'org.nimiplatform.deeptutor',
  slug: 'deeptutor',
  displayName: 'DeepTutor',
  description: 'Ask questions, study readings with citations and keep the explanations worth revisiting in your PC learning workspace.',
  surfaceTone: 'auto',
  accessMode: 'auth-required',
  carrier: 'native',
  aiSlots: [
    {
      slotId: 'main',
      capabilityContract: 'text.generate',
      label: 'Learning & Writing',
      description: 'Primary model for tutoring, problem solving, and Co-Writer.',
      required: true,
    },
    {
      slotId: 'embed',
      capabilityContract: 'text.embed',
      label: 'Document Embeddings',
      description: 'Embedding model for indexing and searching knowledge bases and study documents.',
      required: false,
    },
    {
      slotId: 'speech',
      capabilityContract: 'audio.synthesize',
      label: 'Read-Aloud Speech',
      description: 'Optional speech model and voice for reading explanations and lessons aloud.',
      required: false,
    },
    {
      slotId: 'transcribe',
      capabilityContract: 'audio.transcribe',
      label: 'Speech Transcription',
      description: 'Optional speech-to-text model for voice recording and audio study materials.',
      required: false,
    },
    {
      slotId: 'image',
      capabilityContract: 'image.generate',
      label: 'Image Generation',
      description: 'Optional model for generating diagrams and visual study illustrations.',
      required: false,
    },
    {
      slotId: 'video',
      capabilityContract: 'video.generate',
      label: 'Video Generation',
      description: 'Optional model for generating study explanation videos.',
      required: false,
    },
  ],
} as const;

export default function DesktopShellMount() {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (!document.getElementById('nimi-shell-bootstrap')) {
      const script = document.createElement('script');
      script.type = 'application/json';
      script.id = 'nimi-shell-bootstrap';
      script.textContent = JSON.stringify(DESKTOP_BOOTSTRAP);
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
