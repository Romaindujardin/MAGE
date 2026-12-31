# Identité visuelle de MAGE

Ce dossier conserve les **logos originaux** du petit mage MAGE. Ils ne sont pas
chargés par l'application : les icônes de production restent dans `public/`.

## Logos originaux

Images générées le 16 décembre 2026, au format 1920 × 2066, conservées sans
modification.

| Fichier | Sujet | Fond | Original |
| :--- | :--- | :--- | :--- |
| `originaux/chapeau-fond-blanc.jpg` | Chapeau seul | Blanc | `Gemini_Generated_Image_7b2570e80109d6a4.jpeg` |
| `originaux/chapeau-transparent.png` | Chapeau seul | Transparent | `Gemini_Generated_Image_ebfaf687275bc77f.png` |
| `originaux/mage-entier-fond-blanc.jpg` | Mage entier avec bâton | Blanc | `Gemini_Generated_Image_8c32816f942d965b.jpeg` |
| `originaux/mage-entier-transparent.png` | Mage entier avec bâton | Transparent | `Gemini_Generated_Image_aaebd4027407c055.png` |
| `originaux/buste-fond-blanc.jpg` | Buste (chapeau, visage, barbe) | Blanc | `Gemini_Generated_Image_3169d46693a546b5.jpeg` |
| `originaux/buste-transparent.png` | Buste (chapeau, visage, barbe) | Transparent | `Gemini_Generated_Image_c7dc99f03420d9bb.png` |

Les versions PNG transparentes sont les plus adaptées à une réutilisation sur
un fond sombre ou clair. Les JPEG à fond blanc servent de référence pour la
découpe et les retouches.

Les empreintes SHA-256 des originaux sont dans `SHA256SUMS` :

```bash
cd branding/originaux && shasum -a 256 -c ../SHA256SUMS
```

## Icônes de production

Les versions vectorielles utilisées par l'interface sont dans `public/` :

| Fichier | Usage |
| :--- | :--- |
| `public/mage-entier.svg` | Mascotte entière |
| `public/mage-tete.svg` | Tête du mage |
| `public/mage-chapeau.svg` | Chapeau seul |
| `public/mage-chapeau-outline.svg` | Chapeau en contour |
| `public/favicon.svg`, `public/favicon.png` | Favicon |
| `public/apple-touch-icon.png`, `public/apple-touch-icon-precomposed.png` | Icônes Apple (écran d'accueil iOS), mage entier sur fond sombre |
| `public/icon-192.png`, `public/icon-512.png` | Icônes d'application (manifeste web), mage entier sur fond sombre |
| `public/icon-maskable-512.png` | Icône maskable Android (mage entier dans la zone de sécurité) |
| `public/manifest.webmanifest` | Manifeste de l'application web (mode plein écran) |

Les icônes de production sont dérivées du style pixel art du mage. Les icônes
PWA et Apple sont rasterisées depuis `public/mage-entier.svg` (mage entier
centré sur fond `#0a0a0a`, sans transparence) en PNG RGB 8 bits ;
`public/favicon.ico` reprend le chapeau de `public/favicon.svg`. Toute retouche
doit rester cohérente avec les originaux ci-dessus.
