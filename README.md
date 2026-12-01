<p align="center">
  <a href="https://github.com/ET-Bridge/webapp">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="public/img/logo/logo-dark.png">
      <source media="(prefers-color-scheme: light)" srcset="public/img/logo/logo-light.png">
      <img alt="ETBridge Logo" src="public/img/logo/logo-dark.png" width="96" height="96">
    </picture>
  </a>
</p>

<h1 align="center">ETBridge</h1>

<p align="center">
  An open-source, client-side web interface and Progressive Web App for students using the ETLab portal.
  <br />
  Fast, clean, offline-ready, with automated 75% bunk margin calculations, self-reported duty leave tracking, and 4-hour background auto-sync.
</p>

<p align="center">
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square" alt="MIT License" />
  </a>
  <a href="https://www.typescriptlang.org/">
    <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  </a>
  <a href="https://react.dev/">
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
  </a>
  <a href="https://vitejs.dev/">
    <img src="https://img.shields.io/badge/Vite-6-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 6" />
  </a>
  <a href="https://web.dev/progressive-web-apps/">
    <img src="https://img.shields.io/badge/PWA-Ready-5A0FC8?style=flat-square&logo=pwa&logoColor=white" alt="PWA Ready" />
  </a>
  <a href="https://etbridge.nimd.me/docs">
    <img src="https://img.shields.io/badge/Docs-Technical%20Reference-6366f1?style=flat-square" alt="Documentation" />
  </a>
  <a href="https://github.com/ET-Bridge/webapp">
    <img src="https://img.shields.io/badge/Backend-Zero--Knowledge%20(Direct%20API)-10b981?style=flat-square" alt="Zero Backend" />
  </a>
</p>

---

## Contents

- [Overview](#overview)
- [Motivation](#motivation)
- [Technical Documentation (/docs)](#technical-documentation)
- [Architecture & Security](#architecture--security)
- [Key Features](#key-features)
  - [Attendance & 75% Cutoff Calculation](#attendance--75-cutoff-calculation)
  - [Duty Leave Projection](#duty-leave-projection)
  - [Results: Internals & University](#results-internals--university)
  - [Series Exams](#series-exams)
  - [Live Timetable & Substitutions](#live-timetable--substitutions)
  - [Offline Caching](#offline-caching)
- [Mobile Installation](#mobile-installation)
- [Local Development](#local-development)
- [Deployment](#deployment)
- [Supported Institutions](#supported-institutions)
- [About the Author](#about-the-author)
- [License & Legal Disclaimer](#license--legal-disclaimer)

---

## Overview

ETBridge is a community-built web application designed for university students whose colleges utilize the ETLab academic management platform. It acts as a lightweight, reactive presentation layer on top of ETLab's official student REST API.

Unlike wrapped webview applications, ETBridge executes entirely inside the user's browser, stores session state locally, and offers utilities specifically built for day-to-day student needs — such as safe bunk margin projections and duty leave tracking.

---

## Motivation

The official ETLab mobile application has long suffered from stability, performance, and user-experience issues:

- Protracted startup times and frequent session expirations.
- Sluggish webview rendering that reloads full pages on simple interactions.
- Fragmented navigation that buries vital metrics (like subject-wise attendance percentages and duty leaves) behind multiple nested menus.
- Complete unavailability during brief network drops in lecture halls.

ETBridge was built to provide a clean, modern alternative: instantaneous cold starts, transparent attendance calculations, offline caching, and respectful zero-knowledge data handling.

---

## Technical Documentation

A comprehensive, developer-focused technical specification explaining the zero-backend architecture, reverse-engineered ETLab REST endpoints, mathematical attendance formulas, and guide to creating your own client is available at:

**[https://etbridge.nimd.me/docs](https://etbridge.nimd.me/docs)** (or route `/docs` locally)

Topics covered in the documentation:
- **System Architecture & Zero-Backend Design**: Direct browser-to-API communication with `https://api2.students.etlab.app/api/v1` without intermediary proxies.
- **Reverse-Engineered ETLab REST API Dictionary**: Detailed schemas for `/login`, `/profile`, `/attendancebysubject`, `/timetablenew`, `/evaluations`, `/semesterlist`, `/resultinternal`, `/resultsuniversity/ktu`, `/teachers`, `/dutyleaves/overview`, `/studymaterials`, `/fees`, and `/syllabus`.
- **75% Attendance & Bunk Margin Algebra**: Mathematical equations for calculating maximum bunk allowance and minimum attendance recovery classes.
- **Self-Reported Duty Leave Engine**: Hour-level claiming and automatic reconciliation state machine.
- **Offline Caching & PWA Architecture**: Stale-while-revalidate partitioning across localStorage keys.
- **Developer Guide**: Step-by-step instructions for building independent ETLab clients in Flutter, Swift, React Native, or Python.

---

## Architecture & Security

ETBridge follows a 100% static, client-side zero-knowledge architecture. There is no custom backend, proxy server, or middleman database.

```mermaid
sequenceDiagram
    autonumber
    actor Student as Student Browser / PWA
    participant Local as Device LocalStorage & SW
    participant ETLab as Official ETLab REST API (api2.students.etlab.app)

    Student->>ETLab: Direct Authentication (Username + Password + College ID)
    ETLab-->>Student: Bearer JWT Token + Profile Payload
    Student->>Local: Save Session Token & Academic Cache Locally
    Student->>ETLab: Direct Fetch (Attendance, Timetable, Internal Marks)
    ETLab-->>Student: Raw Data Payloads
    Student->>Local: Cache Timetable & Subject List for Offline Access
```

### Security Guarantees

1. **Direct API Communication**: Every network request travels straight from your browser or PWA container to ETLab's official server (`https://api2.students.etlab.app`).
2. **Zero Credential Logging**: Credentials and authentication tokens are kept strictly in browser `localStorage`. No intermediary server ever sees, processes, or logs student data.
3. **Auditable Codebase**: The entire implementation is open-source under the MIT license, enabling complete community code review.

---

## Key Features

### Attendance & 75% Cutoff Calculation

University regulations typically enforce a mandatory 75% attendance threshold per course to qualify for semester examinations. ETBridge automatically calculates exact attendance margins for every subject:

- **When attendance is at or above 75% (Safe)**:
  It computes the exact number of future consecutive lecture hours you can afford to miss without dipping below 75%:

  $$\text{Bunkable Classes} = \left\lfloor \frac{P - 0.75 \times T}{0.75} \right\rfloor$$

  *(where $P$ is present hours and $T$ is total conducted hours).*

- **When attendance is below 75% (Shortage)**:
  It computes the exact number of consecutive upcoming lecture hours you must attend to cross the 75% threshold:

  $$\text{Required Classes} = \left\lceil \frac{0.75 \times T - P}{0.25} \right\rceil$$

### Duty Leave Projection

Official duty leave entries submitted to faculty coordinators often take days or weeks to be verified and entered into the ETLab database. During this window, student attendance numbers appear artificially low.

- ETBridge allows students to log their approved duty leaves by selecting the specific hours of the day (e.g. Periods 4, 5, 6).
- The application dynamically computes projected attendance percentages and updated bunk limits.
- Projected hours are marked with distinct labels so they are never confused with official university records.
- Once faculty officially enters the record in ETLab, ETBridge detects the match (same date and hour) and moves it to **Now in ETLab** automatically.
- The Duty Leaves tab keeps the two sources apart: **From ETLab · official** (green) lists every request ETLab has on record with its dates, hour numbers and status, plus the hours ETLab credited to each subject; **Self-reported · this device** (amber) lists what you logged yourself, which never leaves your browser.

### Results: Internals & University

The Results tab mirrors ETLab's own Results page, for **every semester** you have been enrolled in:

- **Internals** (`/resultinternal?sem_id=`): the internal mark out of the maximum for each subject, with a percentage bar. Semesters come from `/semesterlist`.
- **University** (`/resultsuniversity/ktu?sem_position=`): SGPA, CGPA, earned and total credits, and each course's credits, grade, status and attendance. Values KTU hasn't published yet show as "-" rather than 0.

### Series Exams

Exam filters are built from the titles ETLab returns ("Series 1", "Series 2", "Series 3", retests…). Many colleges run the model exam as **Series 3**, so nothing is hardcoded. The Academics page also has a semester selector to view past semesters' exams and assignments.

### Split Courses

Some courses are taught as separate batches, e.g. a theory part and a lab part. ETLab's `/attendancebysubject` returns one combined row for them with `is_split_aggregate: true` and the individual parts in `split_components` (each with its own code, type, teacher, attended/total hours and percentage). ETBridge shows the combined percentage on the subject card with each part listed under it, the same way ETLab's own app does.

### Live Timetable & Substitutions

- Detects ongoing and upcoming lecture periods in real time using the device's local clock.
- Identifies faculty substitution assignments and flags altered routines clearly.
- Day-wise routine viewer formatted to Indian academic timetable conventions (`DD/MM/YYYY`).

### Offline Caching & 4-Hour Auto-Sync

- **Stale-While-Revalidate Engine:** Timetable schedules, recent attendance records, internal evaluations, and profiles are cached in partitioned localStorage with timestamp metadata.
- **4-Hour Staleness Threshold:** Data older than 4 hours is automatically flagged as stale. ETBridge queries the upstream API silently in the background on app open, tab refocus, or via a 15-minute periodic watchdog timer.
- **Offline Fault Tolerance:** If network connectivity drops inside lecture halls, the client automatically falls back to cached data, avoiding blank screens or error banners.
- **Full PWA Shell:** Built with a Service Worker caching engine via `vite-plugin-pwa` and Workbox for instant cold starts.

---

## Mobile Installation

### Android: native app
Android has a native Kotlin/Compose app ([ET-Bridge/android](https://github.com/ET-Bridge/android)) with
offline data, home-screen widgets, notifications and in-app updates.

1. On [etbridge.nimd.me](https://etbridge.nimd.me), tap **Download Android App**. Or grab
   `ETBridge-vX.Y.Z.apk` from [GitHub Releases](https://github.com/ET-Bridge/android/releases/latest).
2. Open the downloaded file. If Android asks, allow your browser to **Install unknown apps**.
3. Tap **Install**. Later versions update from inside the app.

The download button reads the current APK link from `public/android-update.json` (written by the
Android repo's `scripts/release.sh`), so it always points at the latest release.

### iOS / iPadOS (Safari): web app
ETBridge is a Progressive Web App (PWA), so no App Store download is needed.
1. Open the deployment URL in **Safari**.
2. Tap the **Share** button (the square icon with an upward arrow) at the bottom toolbar.
3. Scroll down and tap **Add to Home Screen**.
4. Tap **Add** in the top-right corner.
5. Launch ETBridge from your home screen for a fullscreen experience without Safari address bars.

---

## Local Development

### Prerequisites

- [Node.js](https://nodejs.org/) (version 18 or later)
- [pnpm](https://pnpm.io/) (version 8 or later, or npm/yarn)

### Setup

```bash
# 1. Clone the repository
git clone https://github.com/ET-Bridge/webapp.git
cd et-bridge

# 2. Install dependencies
pnpm install

# 3. Start development server
pnpm dev
```

The development server will spin up at `http://localhost:5173`.

### Available Scripts

| Command | Description |
| :--- | :--- |
| `pnpm dev` | Starts Vite dev server with Hot Module Replacement |
| `pnpm typecheck` | Type-checks the project with `tsc -b` (the build does not) |
| `pnpm build` | Builds minified production assets and the service worker to `/dist` |
| `pnpm preview` | Locally serves the production build in `/dist` |

---

## Deployment

ETBridge compiles into a static single-page application with optional Cloudflare Pages edge functions:

### Cloudflare Pages (Recommended)
1. Link your GitHub repository in the Cloudflare Pages dashboard.
2. Build command: `pnpm build`
3. Output directory: `dist`
4. Root directory: `/`
5. The included serverless edge function at `functions/api/[[path]].js` transparently proxies `/api/v1/*` requests to ETLab, resolving cross-origin browser policies across any custom domain.

### Vercel / Netlify / Static Host
1. Import the repository.
2. Build command: `pnpm build`
3. Output directory: `dist`

---

## Supported Institutions

ETBridge works with any college or university using ETLab's student portal. The institute identifier corresponds to the subdomain of your portal:

| Subdomain | Institute Code | Institution Example |
| :--- | :--- | :--- |
| `gcek.etlab.app` | `gcek` | Government College of Engineering Kannur |
| `mace.etlab.app` | `mace` | Mar Athanasius College of Engineering |
| `rit.etlab.app` | `rit` | Rajiv Gandhi Institute of Technology Kottayam |
| `tkmce.etlab.app` | `tkmce` | TKM College of Engineering Kollam |
| `geck.etlab.app` | `geck` | Government Engineering College Kozhikode |
| `jec.etlab.app` | `jec` | Jyothi Engineering College |

To sign in, select or enter your college's institute code alongside your normal student admission number and password.

---

## About the Author

Created and maintained by [NiMD](https://nimd.me) (Niranjan M D).

If you encounter a bug, have a feature suggestion, or would like to contribute, please [open an issue](https://github.com/ET-Bridge/webapp/issues) or submit a pull request on GitHub.

---

## License & Legal Disclaimer

### License

This project is licensed under the [MIT License](LICENSE).

```text
MIT License

Copyright (c) 2026 NiMD

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
...
```

### Legal Disclaimer

ETBridge is an independent, community-driven open-source project. It is not affiliated, associated, authorized, endorsed by, or in any way officially connected with ETLab, Etuwa Concepts, or any of their subsidiaries or affiliates. All official product names, logos, and trademarks belong to their respective owners.
