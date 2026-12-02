import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Helper standar shadcn/ui: gabungkan class Tailwind dan selesaikan bentrok (mis. h-10 vs h-8).
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}
