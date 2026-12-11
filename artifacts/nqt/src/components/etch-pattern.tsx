export function EtchPattern({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1600 900"
      preserveAspectRatio="xMidYMid slice"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="1600" height="900" fill="#FFFFFF" />
      <g
        stroke="#0F0F0F"
        strokeWidth="22"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* Top-left & upper band */}
        <path d="M 96 14 C 132 42, 168 58, 212 46" />
        <path d="M -20 156 C 42 74, 88 68, 128 112" />
        <path d="M 192 152 C 218 118, 260 116, 286 148" />
        <path d="M 294 -12 C 338 82, 434 78, 456 -8" />
        <path d="M 526 68 L 636 22" />
        <path d="M 730 -16 C 698 54, 718 122, 766 154" />
        <path d="M 884 -10 C 896 42, 954 38, 950 96 C 946 138, 976 164, 964 198" />
        <path d="M 1044 12 L 1164 68" />
        <path d="M 1310 -12 C 1272 58, 1220 96, 1188 156" />
        <path d="M 1422 -14 C 1396 46, 1410 104, 1456 142" />
        <path d="M 1554 22 L 1624 -12" />

        {/* Upper-mid band */}
        <path d="M 98 206 C 148 164, 212 184, 248 256" />
        <path d="M 412 204 C 446 156, 488 156, 514 202 C 540 248, 578 246, 610 198 C 642 152, 682 158, 704 206 C 724 246, 756 246, 774 228" />
        <path d="M 804 94 L 914 134" />
        <path d="M 1054 126 C 1138 148, 1148 256, 1058 292" />
        <path d="M 902 276 L 972 246" />
        <path d="M 1200 184 L 1264 268 L 1352 198" />
        <path d="M 1378 164 L 1474 136" />
        <path d="M 1564 138 C 1524 166, 1518 220, 1556 254" />

        {/* Mid band around hero card */}
        <path d="M 68 296 L 78 416" />
        <path d="M 178 364 C 210 318, 266 322, 290 368" />
        <path d="M 278 424 C 314 398, 344 358, 372 324 C 398 292, 434 294, 460 326 C 484 356, 520 356, 548 326" />
        <path d="M 556 382 L 642 300" />
        <path d="M 800 320 C 824 388, 868 414, 926 392" />
        <path d="M 918 332 C 958 310, 998 332, 998 378" />
        <path d="M 1110 356 C 1160 398, 1236 390, 1272 346" />
        <path d="M -24 446 C 24 484, 72 486, 114 456" />
        <path d="M 1542 402 L 1624 426" />

        {/* Lower-mid & bottom-left */}
        <path d="M -18 552 C 32 586, 68 588, 96 560" />
        <path d="M 96 604 C 66 648, 70 704, 112 742 C 138 764, 156 764, 178 756" />
        <path d="M -10 818 L 72 786" />
        <path d="M 218 824 C 222 868, 256 894, 304 892" />

        {/* Bottom-center & bottom-right */}
        <path d="M 412 858 C 442 802, 496 774, 560 778" />
        <path d="M 664 794 L 626 896" />
        <path d="M 548 896 L 604 834" />
        <path d="M 754 786 L 876 806" />
        <path d="M 926 764 C 902 820, 922 874, 980 894" />
        <path d="M 1018 764 C 1076 742, 1142 758, 1184 804" />
        <path d="M 1228 738 C 1222 798, 1244 852, 1296 894" />
        <path d="M 1344 748 C 1356 812, 1412 856, 1478 850" />
        <path d="M 1492 558 C 1542 542, 1584 574, 1592 624" />
        <path d="M 1538 696 C 1502 728, 1492 778, 1528 814" />
        <path d="M 1596 812 C 1544 844, 1514 874, 1496 912" />
      </g>

      {/* Signature vermilion squiggle positioned prominently on the right above the hero card */}
      <path
        d="M 1255 375 C 1265 318, 1300 306, 1338 326 C 1374 346, 1412 326, 1424 278 C 1436 232, 1472 218, 1528 228"
        stroke="#DF3E2E"
        strokeWidth="22"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
