fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/guards/process_tap.m");
        println!("cargo:rerun-if-changed=src/input/access.m");
        println!("cargo:rerun-if-changed=src/platform/pet_hit.m");
        cc::Build::new()
            .file("src/guards/process_tap.m")
            .file("src/input/access.m")
            .file("src/platform/pet_hit.m")
            .flag("-fobjc-arc")
            .compile("process_tap");
        println!("cargo:rustc-link-lib=framework=CoreAudio");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=CoreFoundation");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
        println!("cargo:rustc-link-lib=framework=ApplicationServices");
        println!("cargo:rustc-link-lib=framework=Carbon");
        println!("cargo:rustc-link-lib=framework=IOKit");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let windows =
            tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows.manifest"));
        tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
            .expect("building Windows application resources");
    } else {
        tauri_build::build()
    }
}
