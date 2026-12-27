import { HeadContent, Scripts, createRootRoute } from '@tanstack/react-router'

import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NotFoundPage } from '@/components/error-pages'

import '../styles.css'

const siteName = 'Pitchroom — Vocal Tuning Studio'
const siteDescription = 'Tune vocals, sculpt pitch glides, snap to scales, and build harmonies in a free browser-based studio.'
const shareImage = 'https://usepitchroom.com' + '/android-chrome-512x512.png'
const instagramUrl = 'https://' + 'www.instagram.com' + '/usepitchroom/'
const googleFontsOrigin = 'https://' + 'fonts.' + 'googleapis.com'
const googleStaticOrigin = 'https://' + 'fonts.' + 'gstatic.com'
const googleFontsHref =
  googleFontsOrigin +
  '/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@700;800&display=swap'

const structuredData = JSON.stringify([
  {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Pitchroom',
    alternateName: 'usepitchroom',
    url: 'https://usepitchroom.com',
    logo: shareImage,
    description:
      'Free browser-based vocal pitch and harmony engine for vocalists, producers, and songwriters.',
    sameAs: [instagramUrl],
  },
  {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'Pitchroom',
    url: 'https://usepitchroom.com',
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any (Web Browser)',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
  },
])

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      {
        title: siteName,
      },
      {
        name: 'description',
        content: siteDescription,
      },
      {
        property: 'og:title',
        content: siteName,
      },
      {
        property: 'og:description',
        content: siteDescription,
      },
      {
        property: 'og:url',
        content: 'https://usepitchroom.com',
      },
      {
        property: 'og:image',
        content: shareImage,
      },
      {
        property: 'og:type',
        content: 'website',
      },
      {
        name: 'twitter:card',
        content: 'summary',
      },
      {
        name: 'twitter:image',
        content: shareImage,
      },
    ],
    links: [
      {
        rel: 'preconnect',
        href: googleFontsOrigin,
      },
      {
        rel: 'preconnect',
        href: googleStaticOrigin,
        crossOrigin: 'anonymous',
      },
      {
        rel: 'stylesheet',
        href: googleFontsHref,
      },
      {
        rel: 'icon',
        href: '/favicon.ico',
      },
      {
        rel: 'icon',
        type: 'image/png',
        sizes: '32x32',
        href: '/favicon-32x32.png',
      },
      {
        rel: 'apple-touch-icon',
        sizes: '180x180',
        href: '/apple-touch-icon.png',
      },
      {
        rel: 'manifest',
        href: '/site.webmanifest',
      },
    ],
    scripts: [
      {
        type: 'application/ld+json',
        children: structuredData,
      },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: NotFoundPage,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster />
        <Scripts />
      </body>
    </html>
  )
}
