#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if let Err(error) = taenggeu_pet_lib::prepare_windows_elevation() {
        eprintln!("TaenggeuPet could not prepare Windows startup: {error}");
        std::process::exit(1);
    }
    taenggeu_pet_lib::run();
}
