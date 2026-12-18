# Worldball

Browser version **v0.10.0**.

Learn where countries are and recognize their flags with original Polandball-style characters. Both games cover 195 countries, including all 193 UN members plus Vatican City (Holy See) and Palestine. In the browser, practice the whole world, one of six continents, one of 24 focus regions, or a study pack such as The Stans, Baltic States, or Benelux.

## Play in a browser

Choose a region or study pack before starting. Use **Choose multiple regions…** at the bottom of the picker to combine regions in one round. The first visit also shows a short controls guide. Pick **Globe Launch** to practice locations or **Flag Match** to practice flags. The globe keeps its view between questions. Drag, swipe, or scroll with two fingers to spin Earth. Pinch on a touchscreen or trackpad, use the bottom-right zoom buttons, or press the plus and minus keys to zoom. Pull the ball back until the dotted ring is on the target, then release. Releasing a pull inside the ring around the slingshot always cancels, with either a mouse or touch. Escape and right-click also cancel. The introductory control labels disappear after your first shot. You can also select the ball and then the country, focus the globe and use the arrow keys and Enter, or choose **Click or tap** in Settings to select countries directly.

The country under the aiming ring brightens. Hold aim on one country for 0.4 seconds to start zooming in around the aiming point. The zoom continues through small aiming adjustments and slows as it approaches the close-up limit. The globe eases back to the previous view when you aim more than 500 km from where the zoom started, shoot, or cancel. Shots into open water within 20 km of the target count as hits. Shots on other land have 2 km of border leeway.

Regular rounds use the browser’s random number generator to draw a fresh order, with each selected country appearing once. The score counts first-try answers without hints, and the total stays fixed through the round. Use **Review misses** at the end to revisit misses, skips, and questions you solved with a hint.

**Keep guessing** is on by default. In Globe Launch, a wrong guess shows the distance to the target and leaves its location hidden. If the timer expires, you can keep practicing that country untimed. Choose **Move to next question** to reveal each missed answer and see its dashed route. With automatic advance, that feedback stays for two seconds, and correct answers advance as soon as the hit animation finishes. In Settings, choose **Press Next** to control when you move on. After a hit without a hint, the flag stays painted for the rest of the round.

Recall Practice puts due reviews first and shuffles countries within each priority group. The passport lets you review location and flag misses separately. In Settings, choose a 20-second timer or Untimed practice, change the globe controls or distance units, and adjust the theme, volume, sound effects, and optional ambient piano music. The music defaults to off and plays during active rounds. On touch devices with browser vibration support, a brief haptic pulse marks each globe impact and can be turned off in Settings. Your progress and preferences are saved in the current browser.

From the repository root, start a local server with Python 3.

```sh
python3 scripts/serve.py
```

Open [127.0.0.1:4187](http://127.0.0.1:4187).

The game requests frames at the browser’s available refresh rate. The globe retains the same high-resolution canvas and geographic detail while turning or zooming. Actual frame rate depends on the device, browser, and power settings.

## Publish

In GitHub Desktop, choose **File → Add Local Repository**, select the `polandball_map` folder, commit the files to `main`, then choose **Publish repository**. Choose a public repository for GitHub Pages on GitHub Free. [GitHub Desktop instructions](https://docs.github.com/en/desktop/adding-and-cloning-repositories/adding-an-existing-project-to-github-using-github-desktop)

### GitHub Pages

1. On GitHub, open the repository's **Settings → Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**. The repository already includes the workflow.
2. Under **Actions → Publish Worldball**, choose **Run workflow** on `main`.
3. Open the published URL under **Settings → Pages** when the workflow finishes. Future pushes to `main` deploy automatically.

If the workflow reports `Get Pages site failed`, complete step 1 before running it again.

[GitHub Pages setup instructions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

### Vercel

In Vercel, select **Add New → Project** and import the GitHub repository. Keep the root directory at the repository root. The included `vercel.json` serves `public/` as a static site and skips installation and build. Choose **Deploy**. [Vercel GitHub integration](https://vercel.com/docs/git/vercel-for-github)

## Optional Android version

On your first expedition, a short walkthrough introduces the launch controls. In **Globe Launch**, swipe to turn the hand-drawn Earth. Pull back the named flagball and use the dotted ring to line up the landing, then release to launch it. You can also tap the ball to arm it and tap the globe to launch.

A correct shot splats at the landing point and quickly paints the flag inside the country's borders. A missed shot bounces back to the launcher.

Pick a continent, then look under **Focus regions** for smaller practice areas. Choose **Flag identities** to recognize countries by their flagballs, or take a **Mixed expedition** to practice both skills and earn passport stamps.

The app bundles its maps and flags for offline play and saves progress on the device. It runs on Android 8.0 (API 26) or later with an up-to-date Android System WebView.

Open `android/` in Android Studio, or configure JDK 17 and the Android SDK with Platform 36 and Build Tools 35.0.0. Build from the repository root with the Gradle wrapper.

```sh
cd android
./gradlew assembleDebug
```

On Windows, use `gradlew.bat assembleDebug` from `android/`.

The debug APK is at `android/app/build/outputs/apk/debug/app-debug.apk` relative to the repository root. You can also download and unzip the **worldball-expeditions-apk** artifact from a successful **Android APK** workflow run on GitHub. Use Android Studio or `adb install path/to/app-debug.apk` to install it on an emulator or a device with USB debugging enabled. [Android Debug Bridge instructions](https://developer.android.com/tools/adb#move).

## Data and artwork

See the [atlas sources](public/data/SOURCES.md), [flag credits](public/flags/SOURCE.md), and [audio credits](public/audio/SOURCES.md) for attribution and rebuild instructions.
