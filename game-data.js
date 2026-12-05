window.FF_DATA = (function () {
    'use strict';
    /* =====================================================================
       EDIT HERE: settings, rounds, questions and the short explanation
       that is shown before each part of the game.
       Each answer is [text, points]. Points are multiplied by "mult".
       ===================================================================== */
    var CONFIG = {
        roomId: 'asean-feud-2026', // shared room ID (override with ?room=...)
        groupNames: ['Group 1', 'Group 2', 'Group 3', 'Group 4', 'Group 5'],
        hostPin: '2026',        // PIN required to open the Host screen
        groupPins: ['1011', '2022', '3033', '4044', '5055'], // default PIN per group leader
        maxMembersPerGroup: 10, // maximum connected players per group
        maxStrikes: 2,          // strikes before a group sits out the rest of a round
        answerSeconds: 20,      // time a group has to answer on its turn
        stealWindowSeconds: 20, // how long the buzzers stay open for a steal
        stealAnswerSeconds: 20  // time the stealing group has to answer
    };

    /* Rules shown on the starting screen (title, text). */
    var RULES = [
        ['Question and buzzer', 'The host reads a survey question and opens the buzzers. The fastest member to buzz answers first for their group. No early buzzing.'],
        ['Buzzers reopen each turn', 'After every right answer (or after a steal), the buzzers reopen so any active group can buzz in next. You get ' + CONFIG.answerSeconds + ' seconds on your turn.'],
        ['Score points', 'A correct answer flips a tile and earns its points for your group. Answer on Google Meet, and the host flips the tile.'],
        ['Watch your strikes', 'A wrong answer or running out of time is an X. ' + CONFIG.maxStrikes + ' strikes and your group sits out the rest of that round.'],
        ['Steal!', 'When a group misses, it gets an X and the other groups have ' + CONFIG.stealWindowSeconds + ' seconds to buzz in. The fastest buzzer gets ' + CONFIG.stealAnswerSeconds + ' seconds to answer. A wrong steal is an X too.'],
        ['Win the game', 'After the last round, all points are tallied. The highest score wins.']
    ];

    var PARTS = [
        {
            kind: 'round', title: 'Round 1', tag: 'Literary Traditions: Folktales vs. Modern Verse', mult: 1,
            explain: [
                'This round compares the traditional literature of Cambodia and Laos with modern works from Indonesia, Singapore, and Malaysia.',
                'Think about what old tales and oral traditions carry that modern writing carries less of.',
                'Talk it over quietly with your group, then wait for the host to open the buzzers.'
            ],
            question: "Name something more common in Cambodia and Laos's traditional literature than in modern works from Indonesia, Singapore, or Malaysia.",
            answers: [
                ['Oral storytelling / folklore', 35],
                ['Moral lessons / karma', 25],
                ['Folktales and animal fables', 20],
                ['Traditional / Buddhist values', 12],
                ['Lessons on fairness or consequences', 8]
            ]
        },
        {
            kind: 'round', title: 'Round 2', tag: 'Friendship and Connection: Same Vibe, Different Country', mult: 1,
            explain: [
                'Stories from different countries often share the same feelings about people and relationships.',
                'Think about what connects the characters in the ASEAN stories we read.',
                'Remember: ' + CONFIG.maxStrikes + ' strikes and your group is out for this round.'
            ],
            question: 'Name a theme or feeling about relationships and human connection that shows up across the ASEAN stories.',
            answers: [
                ['Friendship / camaraderie', 35],
                ['Loyalty / faithfulness', 25],
                ['Empathy / understanding others', 20],
                ['Trust and emotional support', 12],
                ['Looking beyond oneself', 8]
            ]
        },
        {
            kind: 'round', title: 'Round 3', tag: 'Family, Heritage and Generational Roots', mult: 1,
            explain: [
                'Family and heritage run through many ASEAN works, from mothers and grandparents to changing times.',
                'Think about the people, relationships, and traditions that appear in the stories.',
                'A missed answer opens a steal, so be ready to buzz if another group slips.'
            ],
            question: 'Name something related to family, elders, or heritage that appears in these works.',
            answers: [
                ["A mother's love or grief", 35],
                ['Respect for elders / grandparents', 25],
                ['Generational gap / changing times', 20],
                ['Family sacrifice', 12],
                ['Passing down traditions', 8]
            ]
        },
        {
            kind: 'round', title: 'Round 4', tag: 'History and Culture: What Shaped the Pen?', mult: 1,
            explain: [
                'A country\'s history shapes the stories its writers tell.',
                'Think about what happened in these five countries, and what cultural roots influenced their literature.',
                'Stealing is a smart move while the big answers are still hidden.'
            ],
            question: "Name a historical or cultural factor that influenced how these five countries' literatures developed.",
            answers: [
                ['Colonialism / foreign rule', 35],
                ['Modernization / urban change', 25],
                ['War, conflict, or struggle', 20],
                ['Cultural and religious heritage', 12],
                ['Everyday life and domestic routines', 8]
            ]
        },
        {
            kind: 'round', title: 'Round 5', tag: 'Justice, Wisdom and Consequences', mult: 1,
            explain: [
                'Conflict and wrongdoing test the characters, and the stories show which values matter.',
                'Think about what the characters learn, or fail to learn, when things go wrong.',
                'Only one round is left after this one, so every point counts.'
            ],
            question: 'Name a value or lesson tested when characters face conflict or wrongdoing in these stories.',
            answers: [
                ['Justice / fair judgment', 35],
                ['Wisdom / clear thinking', 25],
                ["Consequences of one's actions", 20],
                ['Honesty / truth', 12],
                ['Greed or betrayal', 8]
            ]
        },
        {
            kind: 'round', title: 'Round 6', tag: 'Finale: Literature as a Bridge to ASEAN Unity', mult: 1,
            explain: [
                'This is the finale. The question is open, so answer in your own words.',
                'Think about what reading each other\'s stories does for people across the ASEAN region.',
                'When the board is done, the host tallies the scores and reveals the winner.'
            ],
            question: 'How can reading literature from other ASEAN countries help build unity and understanding?',
            answers: [
                ['Builds empathy / understanding', 35],
                ['Shows shared human values', 25],
                ['Respects cultural differences', 20],
                ['Connects diverse voices and histories', 12],
                ['Breaks stereotypes / biases', 8]
            ]
        },
        {
            kind: 'final', title: 'Final tally',
            explain: [
                'All rounds are done. The host adds up every point each group earned.',
                'Places are revealed from last to first.',
                'Highest score wins. If groups tie, they share the spot.'
            ]
        }
    ];
    /* ===================== end of editable section ===================== */
    return { CONFIG: CONFIG, RULES: RULES, PARTS: PARTS };
})();
