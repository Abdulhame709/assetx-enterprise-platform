import type { MetadataRoute } from 'next';

/**
 * Web app manifest — makes the portal installable and gives mobile/desktop
 * browsers the Arabic name, RTL direction and brand colours.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'AssetX — إدارة الأصول المؤسسية',
    short_name: 'AssetX',
    description: 'منصة إدارة دورة حياة الأصول للمؤسسات',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    dir: 'rtl',
    lang: 'ar',
    background_color: '#ffffff',
    theme_color: '#1d4ed8',
    icons: [
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
  };
}
