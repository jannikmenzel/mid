#[cfg(not(feature = "thread-language"))]
static GERMAN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(feature = "thread-language")]
thread_local! {
    static GERMAN: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(not(feature = "thread-language"))]
pub fn set_language(lang: &str) {
    GERMAN.store(lang == "de", std::sync::atomic::Ordering::Relaxed);
}

#[cfg(feature = "thread-language")]
pub fn set_language(lang: &str) {
    GERMAN.set(lang == "de");
}

#[cfg(not(feature = "thread-language"))]
pub fn is_de() -> bool {
    GERMAN.load(std::sync::atomic::Ordering::Relaxed)
}

#[cfg(feature = "thread-language")]
pub fn is_de() -> bool {
    GERMAN.get()
}

#[macro_export]
macro_rules! tr {
    ($en:literal, $de:literal) => {
        if $crate::i18n::is_de() { format!($de) } else { format!($en) }
    };
    ($en:literal, $de:literal, $($arg:tt)*) => {
        if $crate::i18n::is_de() { format!($de, $($arg)*) } else { format!($en, $($arg)*) }
    };
}
