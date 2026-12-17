use chrono::NaiveDate;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Clone, Copy)]
pub enum Measure {
    ActiveDays,
    Seconds,
    KeyPresses,
    MouseClicks,
    Focus,
    Album(usize),
    WorkshopSaves,
    WorkshopExports,
    PetInteractions,
}

struct Goal {
    id: &'static str,
    measure: Measure,
    target: u64,
}

const GOALS: &[Goal] = &[
    Goal {
        id: "first-day",
        measure: Measure::ActiveDays,
        target: 1,
    },
    Goal {
        id: "together-hour",
        measure: Measure::Seconds,
        target: 3_600,
    },
    Goal {
        id: "together-ten-hours",
        measure: Measure::Seconds,
        target: 36_000,
    },
    Goal {
        id: "keyboard-1000",
        measure: Measure::KeyPresses,
        target: 1_000,
    },
    Goal {
        id: "mouse-500",
        measure: Measure::MouseClicks,
        target: 500,
    },
    Goal {
        id: "active-seven-days",
        measure: Measure::ActiveDays,
        target: 7,
    },
    Goal {
        id: "focus-first",
        measure: Measure::Focus,
        target: 1,
    },
    Goal {
        id: "focus-ten",
        measure: Measure::Focus,
        target: 10,
    },
    Goal {
        id: "album-letter-to-myself",
        measure: Measure::Album(0),
        target: 15000,
    },
    Goal {
        id: "album-weekend",
        measure: Measure::Album(1),
        target: 15000,
    },
    Goal {
        id: "album-unspecial",
        measure: Measure::Album(2),
        target: 15000,
    },
    Goal {
        id: "workshop-first-save",
        measure: Measure::WorkshopSaves,
        target: 1,
    },
    Goal {
        id: "workshop-first-export",
        measure: Measure::WorkshopExports,
        target: 1,
    },
    Goal {
        id: "pet-bond-50",
        measure: Measure::PetInteractions,
        target: 50,
    },
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    id: &'static str,
    current: u64,
    target: u64,
    unlocked_on: Option<NaiveDate>,
}

// Stable IDs are stored with the statistics and travel in an opted-in backup.
// The progress view never grants or applies a skin.
pub fn all_recorded(unlocked: &BTreeMap<String, NaiveDate>) -> bool {
    GOALS.iter().all(|goal| unlocked.contains_key(goal.id))
}

pub fn record(
    unlocked: &mut BTreeMap<String, NaiveDate>,
    date: NaiveDate,
    value: impl Fn(Measure) -> u64,
) -> bool {
    let mut changed = false;
    for goal in GOALS {
        if value(goal.measure) >= goal.target && !unlocked.contains_key(goal.id) {
            unlocked.insert(goal.id.to_owned(), date);
            changed = true;
        }
    }
    changed
}

pub fn progress(
    unlocked: &BTreeMap<String, NaiveDate>,
    value: impl Fn(Measure) -> u64,
) -> Vec<Progress> {
    GOALS
        .iter()
        .map(|goal| Progress {
            id: goal.id,
            current: value(goal.measure).min(goal.target),
            target: goal.target,
            unlocked_on: unlocked.get(goal.id).copied(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unlocks_once_at_threshold_and_leaves_other_metrics_locked() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 5).unwrap();
        let mut unlocked = BTreeMap::new();
        let value = |measure| {
            if matches!(measure, Measure::KeyPresses) {
                1_000
            } else {
                0
            }
        };
        assert!(record(&mut unlocked, day, value));
        assert!(!record(&mut unlocked, day.succ_opt().unwrap(), value));
        assert_eq!(unlocked.len(), 1);
        assert_eq!(unlocked["keyboard-1000"], day);
    }

    #[test]
    fn unlocks_workshop_and_interaction_branches() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 17).unwrap();
        let mut unlocked = BTreeMap::new();
        let value = |measure| match measure {
            Measure::WorkshopSaves => 1,
            Measure::WorkshopExports => 1,
            Measure::PetInteractions => 50,
            _ => 0,
        };
        assert!(record(&mut unlocked, day, value));
        assert_eq!(unlocked.get("workshop-first-save"), Some(&day));
        assert_eq!(unlocked.get("workshop-first-export"), Some(&day));
        assert_eq!(unlocked.get("pet-bond-50"), Some(&day));
    }
}
