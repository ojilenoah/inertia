// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[derive(serde::Serialize)]
struct ScreenColorCapture {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn capture_screen() -> Result<ScreenColorCapture, String> {
    use base64::Engine;

    let screen = screenshots::Screen::all()
        .map_err(|error| error.to_string())?
        .into_iter()
        .next()
        .ok_or_else(|| "No display is available to capture".to_string())?;
    let image = screen.capture().map_err(|error| error.to_string())?;
    Ok(ScreenColorCapture {
        width: image.width(),
        height: image.height(),
        pixels: base64::engine::general_purpose::STANDARD.encode(image.as_raw()),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // projects are saved as files in a folder the person picks (Documents/Inertia Projects by default)
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        // remembers access to the picked folder across restarts (must come after the fs plugin)
        .plugin(tauri_plugin_persisted_scope::init());
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.invoke_handler(tauri::generate_handler![greet, capture_screen]);
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = builder.invoke_handler(tauri::generate_handler![greet]);
    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
