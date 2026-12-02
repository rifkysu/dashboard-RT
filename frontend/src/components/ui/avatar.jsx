import * as React from 'react';
import * as AvatarPrimitive from '@radix-ui/react-avatar';
import { cn } from '@/lib/utils';

// Avatar gaya shadcn/ui (versi JavaScript). Pemakaian:
//   <Avatar className="h-8 w-8"><AvatarImage src={url} alt="" /><AvatarFallback>AB</AvatarFallback></Avatar>
// Gambar gagal dimuat / belum ada -> AvatarFallback tampil otomatis.
// Catatan: AvatarFallback sengaja TANPA warna latar bawaan; beri latar lewat className-nya
// atau lewat className Avatar (mis. class gradien .sidebar-avatar).
const Avatar = React.forwardRef(({ className, ...props }, ref) => (
  <AvatarPrimitive.Root
    ref={ref}
    className={cn('relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full', className)}
    {...props}
  />
));
Avatar.displayName = AvatarPrimitive.Root.displayName;

const AvatarImage = React.forwardRef(({ className, ...props }, ref) => (
  <AvatarPrimitive.Image
    ref={ref}
    className={cn('aspect-square h-full w-full object-cover', className)}
    {...props}
  />
));
AvatarImage.displayName = AvatarPrimitive.Image.displayName;

const AvatarFallback = React.forwardRef(({ className, ...props }, ref) => (
  <AvatarPrimitive.Fallback
    ref={ref}
    className={cn('flex h-full w-full items-center justify-center rounded-[inherit]', className)}
    {...props}
  />
));
AvatarFallback.displayName = AvatarPrimitive.Fallback.displayName;

export { Avatar, AvatarImage, AvatarFallback };
