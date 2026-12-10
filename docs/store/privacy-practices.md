# The Privacy practices tab

## Single purpose

> VennMeet shows the user's own notes, and an optional layer shared with the other person, on top of a Google Meet call.

## Permission justifications

**storage**

> Keeps the user's notes (decks), their settings and the code of the room they are in, on their own computer. That is how the panel shows their notes, and how a reload of the call rejoins the same room. Nothing in it is sent anywhere.

**Host permission: https://meet.google.com/\***

> VennMeet works only on Google Meet. It needs this to draw the user's notes and the shared layer on the call's page. It does not read the call: no audio, no video, no chat, no list of participants.

## Remote code

> No, I am not using remote code.

Everything that runs is in the package. What the extension receives from the relay is data, never code: the
state of a room, a lesson's words and pictures from the package, and short word recordings (mp3) that are part of
a saved lesson.

## Data usage

"Collected" here means sent off the user's computer to a server we run (the relay). This is a recommendation
for each box, with the reason; **you decide**. When unsure, the safer answer is to tick the box and say what it is.

| Box | Tick? | Why |
|---|---|---|
| Personally identifiable information | **Yes** | In a meeting or interview room, the name a person types to show the other side (optional; "Host" or "Guest" if they type none) goes through the relay. It is held in memory while the room is open and never stored. |
| Health information | No | |
| Financial and payment information | No | |
| Authentication information | **Yes** | The upload key a teacher enters to save a lesson is sent to the relay to check it. Each pilot teacher gets their own; the relay keeps only its fingerprint and the name it was issued to. |
| Personal communications | **Yes** | The text of cards put on a shared layer goes to the other person through the relay. Held in memory while the room is open, never stored or logged. |
| Location | No | VennMeet doesn't ask for or record a location. |
| Web history | No | It runs on meet.google.com only and records no addresses. |
| User activity | **Yes** | In a lesson, the student's moves on the shared stage (what they drag where, the "?" button, which cards they reveal) go to the relay, and the lesson report the teacher gets is made from them. |
| Website content | No | It doesn't read the Meet page, the call, the chat or the participants. |

Certifications (all three are true, tick them):

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

## Privacy policy

> https://vennmeet.dev/privacy
