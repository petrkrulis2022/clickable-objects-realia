import type { ExerciseSet } from "./types.js";

// A whole set, from a real lesson (simple vs continuous, for a Czech student): the five kinds of tab, as the
// format writes them. Useful as a template, in tests, and as the example in a prompt that asks an AI for a set.
export const EXAMPLE_SET: ExerciseSet = {
  "version": 1,
  "title": "Simple or continuous?",
  "topic": "present · past · future",
  "rule": "Simple (left): a fact, a habit, a finished action, a decision or a prediction: do / does, did, will do.\nContinuous (right): in progress at that moment: am doing, was doing, will be doing.",
  "studentLanguage": "Czech",
  "studentLanguageCode": "cs",
  "tabs": [
    {
      "kind": "choose",
      "title": "Simple or continuous?",
      "instructions": "Read each sentence. Simple or continuous? Tick the right side and the words fill in.",
      "choices": [
        "Simple",
        "Continuous"
      ],
      "items": [
        {
          "before": "At nine o'clock last night I",
          "after": "a film, so I didn't hear the phone.",
          "answer": "was watching",
          "hint": "watch",
          "choice": 1,
          "distractor": "watched",
          "tag": "past continuous"
        },
        {
          "before": "Don't worry, I",
          "after": "you tonight. I promise!",
          "answer": "will call",
          "hint": "call",
          "choice": 0,
          "distractor": "will be calling",
          "tag": "future simple"
        },
        {
          "before": "Please be quiet! The baby",
          "after": "right now.",
          "answer": "is sleeping",
          "hint": "sleep",
          "choice": 1,
          "distractor": "sleeps",
          "tag": "present continuous"
        },
        {
          "before": "I",
          "after": "that film last week.",
          "answer": "saw",
          "hint": "see",
          "choice": 0,
          "distractor": "was seeing",
          "tag": "past simple"
        },
        {
          "before": "She",
          "after": "to the gym every Monday.",
          "answer": "goes",
          "hint": "go",
          "choice": 0,
          "distractor": "is going",
          "tag": "present simple"
        },
        {
          "before": "This time tomorrow I",
          "after": "on a beach in Spain.",
          "answer": "will be lying",
          "hint": "lie",
          "choice": 1,
          "distractor": "will lie",
          "tag": "future continuous"
        }
      ]
    },
    {
      "kind": "choose-drag",
      "title": "Tick, then fill",
      "instructions": "Tick simple or continuous. Then drag the right words into the gap.",
      "choices": [
        "Simple",
        "Continuous"
      ],
      "items": [
        {
          "before": "I think Spain",
          "after": "the match tonight.",
          "answer": "will win",
          "hint": "win",
          "choice": 0,
          "distractor": "will be winning",
          "tag": "future simple"
        },
        {
          "before": "Can you call back later? I",
          "after": "a shower at the moment.",
          "answer": "am having",
          "hint": "have",
          "choice": 1,
          "distractor": "have",
          "tag": "present continuous"
        },
        {
          "before": "We",
          "after": "to Italy in 2019.",
          "answer": "went",
          "hint": "go",
          "choice": 0,
          "distractor": "were going",
          "tag": "past simple"
        },
        {
          "before": "In an hour I",
          "after": "on the train to Vienna, so I can't talk then.",
          "answer": "will be sitting",
          "hint": "sit",
          "choice": 1,
          "distractor": "will sit",
          "tag": "future continuous"
        },
        {
          "before": "While I",
          "after": "to work this morning, I saw an accident.",
          "answer": "was driving",
          "hint": "drive",
          "choice": 1,
          "distractor": "drove",
          "tag": "past continuous"
        },
        {
          "before": "Water",
          "after": "at 100 degrees.",
          "answer": "boils",
          "hint": "boil",
          "choice": 0,
          "distractor": "is boiling",
          "tag": "present simple"
        }
      ]
    },
    {
      "kind": "drag",
      "title": "Fill the gaps",
      "instructions": "Drag the right words into each gap. Careful: some words don't fit anywhere.",
      "items": [
        {
          "before": "I usually",
          "after": "tea in the morning.",
          "answer": "drink",
          "hint": "drink",
          "distractor": "am drinking",
          "tag": "present simple"
        },
        {
          "before": "This time next week we",
          "after": "in the Alps.",
          "answer": "will be skiing",
          "hint": "ski",
          "distractor": "will ski",
          "tag": "future continuous"
        },
        {
          "before": "I met my best friend while I",
          "after": "in Prague.",
          "answer": "was studying",
          "hint": "study",
          "distractor": "studied",
          "tag": "past continuous"
        },
        {
          "before": "The phone is ringing. — OK, I",
          "after": "it!",
          "answer": "will get",
          "hint": "get",
          "distractor": "will be getting",
          "tag": "future simple"
        },
        {
          "before": "My brother can't come to the phone. He",
          "after": "his car.",
          "answer": "is fixing",
          "hint": "fix",
          "distractor": "fixes",
          "tag": "present continuous"
        },
        {
          "before": "She",
          "after": "to Prague two years ago.",
          "answer": "moved",
          "hint": "move",
          "distractor": "was moving",
          "tag": "past simple"
        }
      ]
    },
    {
      "kind": "say",
      "title": "Say the words",
      "instructions": "No words this time. Say the missing words, then type them and press Check, or press Show.",
      "items": [
        {
          "before": "Turn the music down, please! I",
          "after": "to study.",
          "answer": "am trying",
          "hint": "try",
          "accept": [
            "'m trying"
          ],
          "distractor": "try",
          "tag": "present continuous"
        },
        {
          "before": "I",
          "after": "sushi for the first time last year.",
          "answer": "ate",
          "hint": "eat",
          "distractor": "was eating",
          "tag": "past simple"
        },
        {
          "before": "This time on Saturday I",
          "after": "at my friend's wedding.",
          "answer": "will be dancing",
          "hint": "dance",
          "accept": [
            "'ll be dancing"
          ],
          "distractor": "will dance",
          "tag": "future continuous"
        },
        {
          "before": "My dad",
          "after": "coffee. He only drinks tea.",
          "answer": "never drinks",
          "hint": "never / drink",
          "distractor": "is never drinking",
          "tag": "present simple"
        },
        {
          "before": "While the teacher",
          "after": "on the board, two students were whispering.",
          "answer": "was writing",
          "hint": "write",
          "distractor": "wrote",
          "tag": "past continuous"
        },
        {
          "before": "I'm sure you",
          "after": "your exam. You've worked so hard!",
          "answer": "will pass",
          "hint": "pass",
          "accept": [
            "'ll pass"
          ],
          "distractor": "will be passing",
          "tag": "future simple"
        }
      ]
    },
    {
      "kind": "translate",
      "title": "Say it in English",
      "instructions": "Read the Czech sentence and say it in English. Then type it and press Check, or press Show.",
      "items": [
        {
          "prompt": "Když zazvonil telefon, zrovna jsem se sprchovala.",
          "answer": "When the phone rang, I was having a shower.",
          "accept": [
            "When the phone rang, I was taking a shower."
          ],
          "tag": "past continuous"
        },
        {
          "prompt": "Myslím, že zítra bude pršet.",
          "answer": "I think it will rain tomorrow.",
          "accept": [
            "I think it's going to rain tomorrow."
          ],
          "tag": "future simple"
        },
        {
          "prompt": "Každé ráno piju kávu.",
          "answer": "I drink coffee every morning.",
          "tag": "present simple"
        },
        {
          "prompt": "Zítra v tuhle dobu budu sedět v letadle.",
          "answer": "This time tomorrow I will be sitting on a plane.",
          "accept": [
            "This time tomorrow I'll be sitting on a plane."
          ],
          "tag": "future continuous"
        },
        {
          "prompt": "Včera jsem potkala Petra v obchodě.",
          "answer": "Yesterday I met Petr in the shop.",
          "accept": [
            "I met Petr in the shop yesterday."
          ],
          "tag": "past simple"
        },
        {
          "prompt": "Zrovna teď vařím večeři.",
          "answer": "I'm cooking dinner right now.",
          "accept": [
            "I am making dinner at the moment."
          ],
          "tag": "present continuous"
        },
        {
          "prompt": "Včera v devět večer jsme se dívali na film.",
          "answer": "At nine last night we were watching a film.",
          "accept": [
            "At nine last night we were watching a movie."
          ],
          "tag": "past continuous"
        },
        {
          "prompt": "Obvykle chodím do práce pěšky.",
          "answer": "I usually walk to work.",
          "accept": [
            "I usually go to work on foot."
          ],
          "tag": "present simple"
        },
        {
          "prompt": "V osm budeme večeřet, tak nevolej.",
          "answer": "We will be having dinner at eight, so don't call.",
          "accept": [
            "We'll be eating dinner at eight, so don't call."
          ],
          "tag": "future continuous"
        },
        {
          "prompt": "Před dvěma lety jsme se přestěhovali do Brna.",
          "answer": "We moved to Brno two years ago.",
          "tag": "past simple"
        },
        {
          "prompt": "Neruš ho, zrovna se učí.",
          "answer": "Don't disturb him, he's studying right now.",
          "accept": [
            "Don't disturb him, he is studying at the moment."
          ],
          "tag": "present continuous"
        },
        {
          "prompt": "Neboj, večer ti zavolám. Slibuju.",
          "answer": "Don't worry, I'll call you tonight. I promise.",
          "accept": [
            "Don't worry, I will call you this evening. I promise."
          ],
          "tag": "future simple"
        }
      ]
    }
  ]
};
