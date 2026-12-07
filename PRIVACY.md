# DGGr privacy policy

_Last updated: 7 December 2026_

DGGr is an unofficial desktop and Android client for destiny.gg chat. It isn't made by or affiliated with destiny.gg.

**In short:** DGGr has no servers of its own, ads or developer-operated analytics. The services below receive data when you use the features that need them. Nothing is sent to the developer.

## What DGGr stores on your device

- **Your destiny.gg login:** the session cookies destiny.gg sets when you log in, or the login key you enter. They're kept in the app's private storage and sent only to destiny.gg.
- **In-app sign-in on Android.** A separate browser inside DGGr temporarily keeps cookies and site data for destiny.gg and providers used there. DGGr clears that browser data when you finish or cancel sign-in, or the next time DGGr opens after an interrupted sign-in. Google sign-in opens in your default browser, which manages its own cookies. DGGr keeps any destiny.gg session you import in its private storage and sends it only to destiny.gg.
- **Chat settings:** stored locally. When you're logged in, they're also saved to your destiny.gg profile, as the website's own chat does.
- **App preferences, skins and window positions:** stored locally only.
- **Recent chat and emote data:** cached locally so the app starts faster.
- **Kick chat history (desktop).** DGGr keeps displayed Kick messages, sender names, message IDs and source channels in memory for up to 24 hours. Turning off Kick chat, signing out of Kick or removing its keys clears that history.
- **Muted Kick senders (desktop).** When you mute someone, DGGr saves their Kick user ID and displayed name on this device so the mute still works after a restart. Muting removes their displayed Kick messages and hides new ones. The list stays on this device until you unmute the sender, sign out of Kick, remove your Kick keys, or DGGr detects that Kick has revoked or reduced your authorization.
- **Kick authorization changes (desktop).** If Kick confirms during a sign-in or token refresh that your existing authorization has been revoked or reduced, DGGr clears the saved Kick sign-in tokens and account name, displayed Kick history, and local Kick mutes. A temporary connection failure leaves them in place.
- **Power user chats (off by default).** If you turn on Power user and add your own Kick or Google keys, DGGr stores those keys and the sign-in tokens Kick or Google give it, encrypted with your system's credential store, plus the channels or streams you choose. They stay until you remove them in Settings. They are never uploaded to destiny.gg.
- **The message you're writing (Android):** while you're away from the app, an unsent message is kept in the app's private storage so it's still there if Android closes DGGr. It's deleted when you send or clear it.

Log out from the app to remove your login. Uninstalling DGGr removes everything it stored on your device.

## What DGGr sends, and to whom

| When you…                                                               | DGGr contacts                                                                                                                                                                                                                                                                                        | What it sends                                                                                                                                                                                          |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Use chat                                                                | destiny.gg (`chat.destiny.gg`, `www.destiny.gg`, `cdn.destiny.gg`)                                                                                                                                                                                                                                   | Your login, the messages and whispers you send, and your chat settings when you're logged in                                                                                                           |
| Log in                                                                  | Destiny.gg (`www.destiny.gg`) and the sign-in provider you choose. Google sign-in (`accounts.google.com`) uses your default browser.                                                                                                                                                                 | The login pages receive what you enter and their own cookies. For Google, DGGr opens a fresh destiny.gg login page in your browser. DGGr never reads or stores your password.                          |
| Scan a login QR code on Android                                         | Google Play services’ code scanner (Google ML Kit)                                                                                                                                                                                                                                                   | The image and scanned code are processed on-device. Google receives SDK diagnostics such as device and app information, identifiers, usage and performance metrics.                                    |
| Prepare a report about a public destiny.gg message                      | Your email app, with `contact@destiny.gg` as the recipient                                                                                                                                                                                                                                           | The draft includes the selected message, sender, time and any reason you enter. You can edit or discard it. If you send it, destiny.gg receives the email and your sending address.                    |
| Open a Kick message’s channel or choose Report on Kick                  | Kick (`kick.com`) in your default browser                                                                                                                                                                                                                                                            | The channel address and your browser’s usual request information, including applicable Kick cookies. You choose the message and submit the report on Kick.                                             |
| Open an Amazon link from chat                                           | The Amazon site in the posted link, in your default browser                                                                                                                                                                                                                                          | The posted address, including any existing affiliate tag, and your browser’s usual request information. DGGr does not add or replace the tag.                                                          |
| Upload to femboy.beauty                                                 | femboy.beauty                                                                                                                                                                                                                                                                                        | The file you choose and anything you enter on the upload site                                                                                                                                          |
| Open Imgur to upload                                                    | Imgur (`imgur.com`) in your default browser                                                                                                                                                                                                                                                          | Your browser sends its usual request information, including any applicable Imgur cookies. If you choose a file there, your browser uploads it to Imgur.                                                |
| Upload to Litterbox                                                     | Litterbox (`litterbox.catbox.moe`, operated by `catbox.moe`)                                                                                                                                                                                                                                         | The file you choose, its expiry time and a `User-Agent` of `DGGr` to identify the app                                                                                                                  |
| Preview a YouTube video link                                            | YouTube (`youtube.com`, oEmbed)                                                                                                                                                                                                                                                                      | The video link, to show a preview.                                                                                                                                                                     |
| Choose **Load X post** after reading the notice                         | X’s official embed and media services (`twitter.com`, `x.com` and `twimg.com`, including their subdomains)                                                                                                                                                                                           | The public post ID and the requests needed to display it. X can receive your IP address, browser and operating system details, information about the page displaying the post, and applicable cookies. |
| Look up a user's message history                                        | rustlesearch.dev                                                                                                                                                                                                                                                                                     | The username                                                                                                                                                                                           |
| Check for or install a new version (not in the Microsoft Store version) | GitHub (`api.github.com`, `github.com`, `githubusercontent.com`)                                                                                                                                                                                                                                     | A request for the latest DGGr release. When you click **Update**, it downloads the new version.                                                                                                        |
| Turn on Power user and connect Kick                                     | Kick (`id.kick.com`, `api.kick.com`), using your own Kick app's keys. Kick delivers chat to the webhook address you set up, through your own tunnel (for example Cloudflare Tunnel or ngrok), which forwards it to DGGr on your computer, and `files.kick.com` for the emote images in Kick messages | Your Kick app's keys, the channel you choose, the messages you send to Kick, and the moderation commands you give there (who you ban, time out or unban, how long, and your reason)                    |
| Turn on Power user and connect YouTube                                  | Google (`www.googleapis.com`, `accounts.google.com`, `oauth2.googleapis.com`), using your own Google API key or OAuth client                                                                                                                                                                         | Your keys, the live stream you choose, the messages you send to YouTube chat, and the moderation commands you give there (who you ban, time out or unban, and how long)                                |

X may use information about posts you view for personalization and interest-based advertising. Choose **Cancel** to skip loading the post. To turn off personalization and interest-based advertising on X, open its Personalization and data settings and disable those options. [X’s settings instructions](https://help.x.com/en/personalization-data-settings)

Images and emotes in chat load from the sites that host them. As when you browse the web, those sites see your IP address. Each service above handles your data under its own privacy policy.

All connections use HTTPS or secure WebSockets (TLS).

## What DGGr doesn't do

- DGGr does not send analytics, usage statistics or crash reports to its developer. Google’s Android QR scanner sends SDK diagnostics to Google as described above.
- It shows no ads and contains no trackers.
- It doesn't sell or share your data.
- It doesn't access your contacts, location, camera or microphone. On Android, QR login uses Google Play services' code scanner, which doesn't give DGGr camera access.
- On Android, DGGr asks only for: internet access; network status, to wait for a connection instead of retrying while you're offline; notifications and a background service, only if you turn on "Stay connected in the background"; and permission to install updates, used only when you tap **Update**.

## Children

DGGr is a client for an existing community chat and isn't directed at children. destiny.gg's own terms decide who may use its chat.

## Who is responsible

DGGr is developed by Rodrigo Amaral, in Portugal. Contact: rodrigoamaral@rodrod.pt.

The developer doesn't receive any of your data. The app keeps it on your device and sends it only to the services above. Each of those services is responsible for what it receives. For data you send to destiny.gg, contact destiny.gg.

## Your rights (GDPR)

If you're in the European Union or the UK, data protection law gives you rights over your personal data. They include the right to access it, correct it, delete it, object to its use and take a copy of it. With DGGr you exercise most of these directly: everything the app holds is on your device and goes away when you log out or uninstall.

DGGr handles your data only to provide the features you use (GDPR Article 6(1)(b)). It keeps the data until you log out, change it or uninstall the app.

Some services above, such as GitHub, YouTube and Imgur, are based outside the EU. When you use a feature that contacts one of them, your request goes to that service under its own privacy policy.

For questions or requests about DGGr, email rodrigoamaral@rodrod.pt. You can also complain to your data protection authority. In Portugal, that's the Comissão Nacional de Proteção de Dados (CNPD, https://www.cnpd.pt).

## Changes

Changes to this policy will be published here with a new date. You can also ask questions in the issues at https://github.com/Rod-Amaral/DGGr/issues.
