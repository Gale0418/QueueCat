import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";

// Faithful handcrafted QueueCat mascot icon v3 (strict SVG 1.1 for librsvg/sharp).
// Directly mirrors user closeup & assets/cat-happy-v3.png.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <clipPath id="badge-clip">
      <rect x="4" y="4" width="120" height="120" rx="30" />
    </clipPath>

    <!-- Warm peach-pink to soft lavender squircle backdrop -->
    <linearGradient id="bg-grad" x1="10" y1="6" x2="118" y2="124" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fde5f0" />
      <stop offset="50%" stop-color="#f3d8f0" />
      <stop offset="100%" stop-color="#dcc5ec" />
    </linearGradient>
    <radialGradient id="bg-glow" cx="64" cy="54" r="56" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fff8fc" stop-opacity="0.92" />
      <stop offset="68%" stop-color="#f6dced" stop-opacity="0.3" />
      <stop offset="100%" stop-color="#c6a5de" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="gloss-grad" x1="64" y1="4" x2="64" y2="30" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.4" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
    </linearGradient>

    <!-- Snow-white marshmallow hair with icy-periwinkle shading -->
    <linearGradient id="hair-front-grad" x1="0" y1="-34" x2="0" y2="30" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" />
      <stop offset="66%" stop-color="#f7f8ff" />
      <stop offset="100%" stop-color="#dce3fb" />
    </linearGradient>
    <linearGradient id="hair-shadow-grad" x1="0" y1="-22" x2="0" y2="32" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#eef2ff" />
      <stop offset="100%" stop-color="#cad4f2" />
    </linearGradient>
    <linearGradient id="back-hair-grad" x1="64" y1="68" x2="64" y2="126" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#f4f6ff" />
      <stop offset="40%" stop-color="#d8e1fa" />
      <stop offset="78%" stop-color="#f8cee2" />
      <stop offset="100%" stop-color="#f8b7d3" />
    </linearGradient>

    <!-- Mochi skin tone -->
    <linearGradient id="skin-grad" x1="0" y1="-14" x2="0" y2="27" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#fff9f5" />
      <stop offset="75%" stop-color="#ffece4" />
      <stop offset="100%" stop-color="#fce1d7" />
    </linearGradient>

    <!-- Pink inner ear -->
    <linearGradient id="ear-inner-grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffc5db" />
      <stop offset="100%" stop-color="#f29ebb" />
    </linearGradient>

    <!-- Radial peach blush -->
    <radialGradient id="blush-grad" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0%" stop-color="#f99b96" stop-opacity="0.72" />
      <stop offset="65%" stop-color="#f9aca5" stop-opacity="0.34" />
      <stop offset="100%" stop-color="#f9aca5" stop-opacity="0" />
    </radialGradient>

    <!-- Open happy cat mouth -->
    <linearGradient id="mouth-grad" x1="0" y1="10" x2="0" y2="21" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#dc737f" />
      <stop offset="55%" stop-color="#f08f93" />
      <stop offset="100%" stop-color="#fcbcb2" />
    </linearGradient>

    <!-- Pajama sleeve & scalloped collar -->
    <linearGradient id="sleeve-grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" />
      <stop offset="100%" stop-color="#fae9f2" />
    </linearGradient>
    <linearGradient id="cuff-grad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f9c7da" />
      <stop offset="100%" stop-color="#f1a2c0" />
    </linearGradient>

    <linearGradient id="frame-grad" x1="12" y1="6" x2="116" y2="122" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92" />
      <stop offset="52%" stop-color="#cfaee2" stop-opacity="0.82" />
      <stop offset="100%" stop-color="#9e74b9" stop-opacity="0.96" />
    </linearGradient>
  </defs>

  <g clip-path="url(#badge-clip)">
    <!-- Backdrop -->
    <rect x="4" y="4" width="120" height="120" fill="url(#bg-grad)" />
    <circle cx="64" cy="54" r="56" fill="url(#bg-glow)" />
    <rect x="4" y="4" width="120" height="26" fill="url(#gloss-grad)" />

    <!-- Subtle sparkles -->
    <path d="M15 36 L16.5 39.5 L20 41 L16.5 42.5 L15 46 L13.5 42.5 L10 41 L13.5 39.5 Z" fill="#ffffff" fill-opacity="0.94" />
    <path d="M111 22 L112.3 25.3 L115.6 26.6 L112.3 27.9 L111 31.2 L109.7 27.9 L106.4 26.6 L109.7 25.3 Z" fill="#ee8db5" fill-opacity="0.88" />
    <circle cx="112" cy="55" r="2.2" fill="#ffffff" fill-opacity="0.88" />
    <circle cx="17" cy="20" r="1.8" fill="#e99ec0" fill-opacity="0.72" />

    <!-- Flowing back hair below head & behind sleeves -->
    <path d="M23 88 C17 101 18 115 25 126 L104 126 C112 114 113 98 106 86 C98 72 84 68 64 68 C43 68 30 74 23 88 Z"
          fill="url(#back-hair-grad)" stroke="#442d46" stroke-width="2.4" stroke-linejoin="round" />
    <path d="M32 103 C30 112 31 119 35 124 M95 102 C98 110 97 118 93 124"
          fill="none" stroke="#a6b2db" stroke-width="1.3" stroke-linecap="round" stroke-opacity="0.55" />

    <!-- Left raised pajama sleeve -->
    <g>
      <path d="M19 80 C14 78 11 82 12 86 C11 89 14 92 18 91 Z"
            fill="#ffeae2" stroke="#442d46" stroke-width="2.2" stroke-linejoin="round" />
      <path d="M24 77 L18 95 C17 97 19 99 21 98 L30 81 Z"
            fill="url(#cuff-grad)" stroke="#442d46" stroke-width="2.2" stroke-linejoin="round" />
      <path d="M24 78 L52 90 L48 112 L20 96 Z"
            fill="url(#sleeve-grad)" stroke="#442d46" stroke-width="2.3" stroke-linejoin="round" />
      <circle cx="34" cy="92" r="2.4" fill="#f7bdd3" fill-opacity="0.85" />
      <circle cx="31" cy="88" r="1.05" fill="#f7bdd3" fill-opacity="0.85" />
      <circle cx="34.5" cy="87" r="1.05" fill="#f7bdd3" fill-opacity="0.85" />
      <circle cx="38" cy="88.5" r="1.05" fill="#f7bdd3" fill-opacity="0.85" />
    </g>

    <!-- Right raised pajama sleeve -->
    <g>
      <path d="M107 62 C112 59 116 62 115 67 C117 70 115 74 110 73 Z"
            fill="#ffeae2" stroke="#442d46" stroke-width="2.2" stroke-linejoin="round" />
      <path d="M101 59 L111 76 C112 78 110 80 107 79 L96 64 Z"
            fill="url(#cuff-grad)" stroke="#442d46" stroke-width="2.2" stroke-linejoin="round" />
      <path d="M102 60 L75 84 L82 108 L110 77 Z"
            fill="url(#sleeve-grad)" stroke="#442d46" stroke-width="2.3" stroke-linejoin="round" />
      <circle cx="94" cy="78" r="2.5" fill="#f7bdd3" fill-opacity="0.85" />
      <circle cx="91" cy="74" r="1.05" fill="#f7bdd3" fill-opacity="0.85" />
      <circle cx="94.5" cy="73" r="1.05" fill="#f7bdd3" fill-opacity="0.85" />
      <circle cx="98" cy="74.5" r="1.05" fill="#f7bdd3" fill-opacity="0.85" />
    </g>

    <!-- Pajama torso, scalloped collar & mini bow -->
    <g>
      <path d="M41 126 C43 107 50 96 58 93 L71 93 C79 96 86 107 88 126 Z"
            fill="url(#sleeve-grad)" stroke="#442d46" stroke-width="2.3" stroke-linejoin="round" />
      <path d="M58 84 L58 95 C58 99 70 99 70 95 L70 84 Z"
            fill="#fad8ce" stroke="#442d46" stroke-width="2.1" stroke-linejoin="round" />
      <path d="M55 92 C51 98 53 105 63 107 L64 97 Z"
            fill="#fff8fc" stroke="#e480a6" stroke-width="1.9" stroke-linejoin="round" />
      <path d="M73 92 C77 98 75 105 65 107 L64 97 Z"
            fill="#fff8fc" stroke="#e480a6" stroke-width="1.9" stroke-linejoin="round" />
      <path d="M64 107 L64 125" fill="none" stroke="#e480a6" stroke-width="1.5" />
      <path d="M64 115 L57.5 111.5 C56.2 113.8 56.2 116.2 57.5 118.5 Z"
            fill="#f48eb4" stroke="#53324c" stroke-width="1.6" stroke-linejoin="round" />
      <path d="M64 115 L70.5 111.5 C71.8 113.8 71.8 116.2 70.5 118.5 Z"
            fill="#f48eb4" stroke="#53324c" stroke-width="1.6" stroke-linejoin="round" />
      <circle cx="64" cy="115" r="2" fill="#ffa8c8" stroke="#53324c" stroke-width="1.4" />
    </g>

    <!-- Soft curved shoulder hair curl gently peeking beside chin -->
    <path d="M40 83 C39 94 45 101 52 102 C48 97 47 90 48 84 Z"
          fill="url(#hair-front-grad)" stroke="#442d46" stroke-width="1.9" stroke-linejoin="round" />

    <!-- HEAD GROUP: tilted -13 deg around center (64, 57) matching user closeup -->
    <g transform="translate(64, 57) rotate(-13)">
      <!-- Subtle soft back bun curve tucked right between left & right cat ears -->
      <path d="M-12 -30 C-7 -38 3 -39 8 -31 Z"
            fill="url(#hair-shadow-grad)" stroke="#442d46" stroke-width="2.2" stroke-linejoin="round" />

      <!-- Soft fluffy lower cheek hair tuft on left side -->
      <path d="M-34 5 C-40 9 -41 16 -34 19 C-31 16 -30 12 -30 7 Z"
            fill="url(#hair-shadow-grad)" stroke="#442d46" stroke-width="2.1" stroke-linejoin="round" />

      <!-- Signature wide & fluffy side-swept white hair wing beside right ear -->
      <path d="M26 -21 C41 -22 53 -13 56 -3 C48 -2 42 1 37 4 C40 8 38 13 33 15 C29 12 27 8 24 2 Z"
            fill="url(#hair-front-grad)" stroke="#442d46" stroke-width="2.5" stroke-linejoin="round" />
      <!-- Subtle shadow wing underneath -->
      <path d="M37 4 C43 6 45 12 40 16 C36 16 33 13 32 10 Z"
            fill="url(#hair-shadow-grad)" stroke="#442d46" stroke-width="2" stroke-linejoin="round" />

      <!-- Left cat ear -->
      <g>
        <path d="M-33 -13 C-41 -23 -45 -35 -40 -39 C-35 -41 -21 -35 -10 -24 Z"
              fill="url(#hair-front-grad)" stroke="#442d46" stroke-width="2.6" stroke-linejoin="round" />
        <path d="M-30 -16 C-36 -24 -38 -31 -35 -35 C-31 -36 -21 -31 -15 -23 Z"
              fill="url(#ear-inner-grad)" stroke="#c76e93" stroke-width="1.3" stroke-linejoin="round" />
      </g>

      <!-- Right cat ear (pointed & triangular at ~12:30, inside safe margin) -->
      <g>
        <path d="M-1 -29 C3 -43 10 -50 15 -48 C21 -46 27 -31 28 -16 Z"
              fill="url(#hair-front-grad)" stroke="#442d46" stroke-width="2.6" stroke-linejoin="round" />
        <path d="M4 -27 C8 -37 12 -42 15 -41 C19 -40 23 -29 22 -18 Z"
              fill="url(#ear-inner-grad)" stroke="#c76e93" stroke-width="1.3" stroke-linejoin="round" />
      </g>

      <!-- Wide soft mochi face -->
      <path d="M-32 1 C-32 -14 -18 -23 0 -23 C18 -23 32 -14 32 1 C32 18 19 27 0 27 C-19 27 -32 18 -32 1 Z"
            fill="url(#skin-grad)" stroke="#442d46" stroke-width="2.6" stroke-linejoin="round" />

      <!-- Soft cheek blushes + fine slash marks -->
      <ellipse cx="-18.5" cy="12" rx="8" ry="4.5" fill="url(#blush-grad)" />
      <ellipse cx="18.5" cy="12" rx="8" ry="4.5" fill="url(#blush-grad)" />
      <path d="M-22 13.2 L-20.5 10.4 M-18.5 13.6 L-17 10.8 M-15 13.2 L-13.5 10.4"
            fill="none" stroke="#ee8189" stroke-width="1.15" stroke-linecap="round" stroke-opacity="0.72" />
      <path d="M13.5 10.4 L15 13.2 M17 10.8 L18.5 13.6 M20.5 10.4 L22 13.2"
            fill="none" stroke="#ee8189" stroke-width="1.15" stroke-linecap="round" stroke-opacity="0.72" />

      <!-- Melting joyful crescent eyes -->
      <g>
        <path d="M-22.5 4.8 C-18.5 -0.8 -10.5 -0.8 -7.2 4.8"
              fill="none" stroke="#3d2134" stroke-width="3.6" stroke-linecap="round" />
        <path d="M-21.5 5.6 C-18 1 -11 1 -8.2 5.4"
              fill="none" stroke="#963653" stroke-width="1.6" stroke-linecap="round" />
        <path d="M-22.5 4.6 L-25.2 3" fill="none" stroke="#3d2134" stroke-width="2.1" stroke-linecap="round" />
        <path d="M-21 -0.2 C-18 -3 -12 -3 -9.5 -0.5"
              fill="none" stroke="#a67c8a" stroke-width="1.15" stroke-linecap="round" />
      </g>

      <g>
        <path d="M7.2 4.8 C10.5 -0.8 18.5 -0.8 22.5 4.8"
              fill="none" stroke="#3d2134" stroke-width="3.6" stroke-linecap="round" />
        <path d="M8.2 5.4 C11 1 18 1 21.5 5.6"
              fill="none" stroke="#963653" stroke-width="1.6" stroke-linecap="round" />
        <path d="M22.5 4.6 L25.2 3" fill="none" stroke="#3d2134" stroke-width="2.1" stroke-linecap="round" />
        <path d="M9.5 -0.5 C12 -3 18 -3 21 -0.2"
              fill="none" stroke="#a67c8a" stroke-width="1.15" stroke-linecap="round" />
      </g>

      <!-- Open happy ":3" cat mouth -->
      <g>
        <path d="M-5.5 11.8 C-5.5 17.5 -3 21.2 0 21.2 C3 21.2 5.5 17.5 5.5 11.8 Q2.8 14.2 0 10.8 Q-2.8 14.2 -5.5 11.8 Z"
              fill="url(#mouth-grad)" stroke="#5b3246" stroke-width="1.8" stroke-linejoin="round" />
        <path d="M-6 11.4 Q-3 14.3 0 10.8 Q3 14.3 6 11.4"
              fill="none" stroke="#4f293c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      </g>

      <!-- Fluffy snow-white marshmallow hair crown & air-bangs (leaving ear tufts nicely visible!) -->
      <path d="M-28 24
               C-36 19 -39 6 -35 -9
               C-31 -25 -17 -33 0 -33
               C17 -33 31 -25 35 -9
               C39 6 36 19 28 24
               C30 16 30 7 27 0
               C25 -5 22 -9 19 -11
               C18 -5 15 -2 11 -1
               C10 -7 8 -12 4 -15
               C3 -6 0 -1 -4 1
               C-5 -6 -8 -11 -12 -14
               C-14 -7 -17 -2 -21 -1
               C-23 -6 -24 -9 -25 -11
               C-27 -6 -29 2 -29 10
               C-29 16 -29 20 -28 24 Z"
            fill="url(#hair-front-grad)" stroke="#442d46" stroke-width="2.5" stroke-linejoin="round" />

      <!-- Very subtle crown hair parting hint + soft eyebrows + glossy highlights -->
      <path d="M-12 -14 C-13 -18 -14 -21 -15 -23 M10 -13 C11 -17 12 -20 12 -22"
            fill="none" stroke="#cdd6f3" stroke-width="1.2" stroke-linecap="round" stroke-opacity="0.55" />
      <!-- Open-bottom white ear tufts seamlessly emerging from hair into pink ear cavities -->
      <path d="M-28 -20 C-30 -25 -26 -28 -22 -26 C-20 -29 -15 -27 -16 -23"
            fill="#ffffff" stroke="#442d46" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M12 -24 C11 -29 15 -32 18 -30 C21 -33 25 -29 23 -24"
            fill="#ffffff" stroke="#442d46" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M-21 -6.5 Q-15.5 -9.5 -10 -7.5" fill="none" stroke="#857ca5" stroke-width="1.6" stroke-linecap="round" />
      <path d="M10 -7.5 Q15.5 -9.5 21 -6.5" fill="none" stroke="#857ca5" stroke-width="1.6" stroke-linecap="round" />
      <ellipse cx="-10" cy="-21.5" rx="5.5" ry="2.5" fill="#ffffff" fill-opacity="0.96" />
      <ellipse cx="4" cy="-22" rx="4.5" ry="2.2" fill="#ffffff" fill-opacity="0.92" />
      <circle cx="13.5" cy="-19.5" r="2" fill="#ffffff" fill-opacity="0.88" />
    </g>
  </g>

  <!-- Crisp outer squircle border -->
  <rect x="4" y="4" width="120" height="120" rx="30" fill="none" stroke="url(#frame-grad)" stroke-width="3.5" />
</svg>`;

await mkdir("public/icons", { recursive: true });
await writeFile("public/icons/queuecat.svg", svg);

for (const size of [16, 32, 48, 128]) {
  await sharp(Buffer.from(svg), { density: 384 })
    .resize(size, size, { kernel: sharp.kernel.lanczos3 })
    .png()
    .toFile(`public/icons/${size}.png`);
}
