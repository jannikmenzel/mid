use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum Diet {
    Vegan,
    Vegetarian,
    Pescetarian,
    Omnivore,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Answer {
    Yes,
    No,
    Maybe,
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Suits {
    pub vegan: Option<Answer>,
    pub vegetarian: Option<Answer>,
    pub pescetarian: Option<Answer>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct DietCheck {
    pub diet: Diet,
    pub suits: Option<Answer>,
}

impl Diet {
    const ALL: [Self; 4] = [
        Self::Vegan,
        Self::Vegetarian,
        Self::Pescetarian,
        Self::Omnivore,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Self::Vegan => "vegan",
            Self::Vegetarian => "vegetarian",
            Self::Pescetarian => "pescetarian",
            Self::Omnivore => "omnivore",
        }
    }

    pub fn of(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|diet| diet.key() == key)
    }

    pub fn allows(self, food: Option<Self>) -> bool {
        food.is_none_or(|food| food <= self)
    }

    pub fn check(self, food: Option<Self>) -> Option<DietCheck> {
        self.answer(food.map(|food| {
            if food <= self {
                Answer::Yes
            } else {
                Answer::No
            }
        }))
    }

    pub fn answer(self, suits: Option<Answer>) -> Option<DietCheck> {
        (self != Self::Omnivore).then_some(DietCheck { diet: self, suits })
    }
}

impl Answer {
    pub fn of(value: Option<i64>) -> Option<Self> {
        match value? {
            0 => Some(Self::No),
            1 => Some(Self::Yes),
            2 => Some(Self::Maybe),
            _ => None,
        }
    }
}

impl Suits {
    pub fn answer(&self, diet: Diet) -> Option<Answer> {
        match diet {
            Diet::Vegan => self.vegan,
            Diet::Vegetarian => self.vegetarian,
            Diet::Pescetarian => self.pescetarian,
            Diet::Omnivore => Some(Answer::Yes),
        }
    }

    pub fn label(&self) -> Option<Diet> {
        match (self.vegan, self.vegetarian, self.pescetarian) {
            (Some(Answer::Yes), _, _) => Some(Diet::Vegan),
            (_, Some(Answer::Yes), _) => Some(Diet::Vegetarian),
            (_, Some(Answer::No), Some(Answer::Yes)) => Some(Diet::Pescetarian),
            (_, Some(Answer::No), _) => Some(Diet::Omnivore),
            _ => None,
        }
    }

    pub fn diet(&self) -> Option<Diet> {
        match (self.vegan, self.vegetarian, self.pescetarian) {
            (Some(Answer::Yes), _, _) => Some(Diet::Vegan),
            (Some(Answer::No), Some(Answer::Yes), _) => Some(Diet::Vegetarian),
            (_, Some(Answer::No), Some(Answer::Yes)) => Some(Diet::Pescetarian),
            (_, Some(Answer::No), Some(Answer::No)) => Some(Diet::Omnivore),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_diet_allows_what_is_stricter_and_what_is_unknown() {
        assert!(Diet::Vegetarian.allows(Some(Diet::Vegan)));
        assert!(Diet::Vegetarian.allows(None));
        assert!(!Diet::Vegetarian.allows(Some(Diet::Pescetarian)));
        assert!(Diet::Omnivore.allows(Some(Diet::Omnivore)));
        for diet in Diet::ALL {
            assert_eq!(Diet::of(diet.key()), Some(diet));
        }
        assert_eq!(Diet::of("carnivore"), None);
    }

    #[test]
    fn a_check_needs_a_diet() {
        assert_eq!(Diet::Omnivore.check(Some(Diet::Omnivore)), None);
        let suits = |food| Diet::Vegan.check(food).unwrap().suits;
        assert_eq!(suits(Some(Diet::Vegan)), Some(Answer::Yes));
        assert_eq!(suits(Some(Diet::Vegetarian)), Some(Answer::No));
        assert_eq!(suits(None), None);
    }

    #[test]
    fn a_label_names_what_is_certain() {
        let label = |vegan, vegetarian, pescetarian| {
            Suits {
                vegan: Answer::of(vegan),
                vegetarian: Answer::of(vegetarian),
                pescetarian: Answer::of(pescetarian),
            }
            .label()
        };
        assert_eq!(label(Some(1), Some(1), Some(1)), Some(Diet::Vegan));
        assert_eq!(label(Some(2), Some(1), Some(1)), Some(Diet::Vegetarian));
        assert_eq!(label(Some(0), Some(0), Some(1)), Some(Diet::Pescetarian));
        assert_eq!(label(Some(0), Some(0), Some(2)), Some(Diet::Omnivore));
        assert_eq!(label(Some(0), Some(2), Some(2)), None);
        assert_eq!(label(None, None, None), None);
    }

    #[test]
    fn a_product_only_gets_a_certain_diet() {
        let suits = |vegan, vegetarian, pescetarian| Suits {
            vegan: Answer::of(vegan),
            vegetarian: Answer::of(vegetarian),
            pescetarian: Answer::of(pescetarian),
        };
        for (product, diet) in [
            (suits(Some(1), Some(1), Some(1)), Some(Diet::Vegan)),
            (suits(Some(2), Some(1), Some(1)), None),
            (suits(None, Some(1), Some(1)), None),
            (suits(Some(0), Some(1), Some(1)), Some(Diet::Vegetarian)),
            (suits(Some(0), Some(0), Some(1)), Some(Diet::Pescetarian)),
            (suits(Some(0), Some(0), Some(0)), Some(Diet::Omnivore)),
            (suits(Some(0), Some(0), Some(2)), None),
            (suits(Some(0), Some(2), None), None),
            (suits(None, None, None), None),
        ] {
            assert_eq!(product.diet(), diet, "{product:?}");
        }
    }
}
