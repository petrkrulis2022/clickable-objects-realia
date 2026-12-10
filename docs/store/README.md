# VennMeet in the Chrome Web Store

Everything the listing form asks for, except the screenshots. Nothing here has been submitted.

## The package

```bash
cd apps/vennmeet
npm run package        # builds (checks, icons, tests, bundles), then zips dist/
```

It writes `apps/vennmeet/release/vennmeet-<version>.zip` with `manifest.json` at the top level, which is what
the dashboard's **Upload new package** wants. The version is in `apps/vennmeet/public/manifest.json` (now 0.1.0);
raise it for every upload after the first.

The package asks for exactly two things, and the build fails if that changes (`scripts/check-permissions.mjs`):

- `storage`
- host access to `https://meet.google.com/*`

## The form, field by field

| Dashboard field | Where the answer is |
|---|---|
| Package | `apps/vennmeet/release/vennmeet-<version>.zip` |
| Name | `VennMeet` (in the manifest) |
| Summary (132 characters at most) | taken from the package: `apps/vennmeet/public/_locales/en` and `/cs` (`listing.en.md`, `listing.cs.md` repeat it) |
| Description | `listing.en.md`, `listing.cs.md` |
| Category, language | `listing.en.md` |
| Store icon, 128x128 | inside the package: `icons/icon-128.png` |
| Screenshots | `screenshots.md` says which five, at 1280x800. **Not made yet.** |
| Small promo tile 440x280, marquee 1400x560 | optional; see `screenshots.md` |
| Single purpose | `privacy-practices.md` |
| Permission justifications | `privacy-practices.md` |
| Remote code | `privacy-practices.md` (No) |
| Data usage | `privacy-practices.md`: a recommendation for each box, with the reason. **Your decision.** |
| Privacy policy URL | https://vennmeet.dev/privacy |
| Homepage URL | https://vennmeet.dev |
| Support URL or email | the contact address, still a placeholder (`contact@placeholder.com`) |

## Icons

The icons are drawn from one file, `apps/vennmeet/icons/mark.svg`, the interim VennMeet mark. The build
(`npm run icons`, part of `npm run build`) renders `public/icons/icon-16.png`, `-32`, `-48` and `-128` from it.
The 128 has the store's 16 px of transparent padding; the toolbar sizes fill their square.

**When the new logo is ready, replace `icons/mark.svg` and build.** That is the whole change.

## Before you submit

- The two Web Store addresses on the site (`site/guide.js`) are one placeholder, `STORE`, until you have the
  listing's URL.
- The lesson maker's "draft from materials" (the Lessons page) talks to a lesson service on the teacher's own
  computer (`localhost:8790`). Nobody who installs from the store has that service, so that one button will not
  work for them. Saving a lesson also needs the relay's upload key, which only you have. Built-in lessons work
  for everyone.
- Lesson reports still say, under "Who talked", that recording and transcription ship "with the next build".
  The privacy policy says nothing of a call is recorded. Decide which is true before you submit.
