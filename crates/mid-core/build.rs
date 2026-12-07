fn main() {
    println!("cargo::rustc-check-cfg=cfg(desktop)");
    println!("cargo::rustc-check-cfg=cfg(mobile)");
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let mobile = os == "android" || os == "ios";
    println!(
        "cargo:rustc-cfg={}",
        if mobile { "mobile" } else { "desktop" }
    );
    tauri_plugin::Builder::new(&[])
        .android_path("android")
        .build();
}
