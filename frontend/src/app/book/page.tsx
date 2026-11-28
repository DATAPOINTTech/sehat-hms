'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function BookRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/');
  }, [router]);

  return (
    <div className="py-20 text-center text-sm text-slate-500">
      Public patient booking is disabled. Redirecting to Staff Reception Desk...
    </div>
  );
}
