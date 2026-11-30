# Recording release checks

Run this checklist on mobile Safari and desktop Chrome against the release candidate. Record the build or commit, device and OS, browser version, tester, date, and pass or fail for each row. For any unresolved failure, record the issue and the release decision before signing off.

| Check | Expected result | Mobile Safari | Desktop Chrome |
| --- | --- | --- | --- |
| Deny microphone access in Guitar Songs, Vocal Songs, and Shared rehearsal. Allow it in browser settings and retry. | Each view gives a recovery action and can start recording after permission is granted. | | |
| Disconnect an external microphone or select a device with no input available. | The app reports the unavailable microphone and allows retry after reconnecting it. | | |
| Record and play back a take in each recording view. | The captured audio plays. Saved and contributed states are distinguishable. | | |
| Interrupt the network during upload, reconnect, and retry with the view still open. | The original audio is reused and a second attempt is not created. | | |
| Keep a rehearsal open on a second account during a replacement. | The old part remains available until contribution succeeds. The listener can play the updated mix without reopening the rehearsal. | | |
| Reopen the saved take from its normal entry point. | The expected recording is available and plays. | | |
