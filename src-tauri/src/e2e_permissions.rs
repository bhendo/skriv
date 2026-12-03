//! The e2e Tauri mock refuses plugin commands the app's capability doesn't
//! grant, going by e2e/fixtures/granted-commands.json. CI's e2e job doesn't
//! build the app, so it has no ACL manifest to work that list out from; this
//! test does, from the manifest tauri-build writes, and checks the fixture.
//! After changing the capability or upgrading Tauri, rewrite the fixture with
//! `UPDATE_E2E_PERMISSIONS=1 cargo test e2e_permissions`.

use serde_json::Value;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

fn file(relative: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(relative)
}

fn read(relative: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(file(relative)).unwrap()).unwrap()
}

/// Add the IPC commands (`plugin:<plugin>|<command>`) that `permission`
/// allows, e.g. `core:event:default` or `dialog:allow-open`.
fn grant(manifest: &Value, permission: &str, granted: &mut BTreeSet<String>) {
    let (plugin, name) = permission.rsplit_once(':').unwrap();
    let entry = &manifest[plugin];
    let set = match name {
        "default" => Some(&entry["default_permission"]["permissions"]),
        _ => entry["permission_sets"]
            .get(name)
            .map(|set| &set["permissions"]),
    };
    if let Some(members) = set {
        for member in members.as_array().unwrap() {
            let member = member.as_str().unwrap();
            match member.contains(':') {
                true => grant(manifest, member, granted),
                false => grant(manifest, &format!("{plugin}:{member}"), granted),
            }
        }
        return;
    }
    let commands = entry["permissions"][name]["commands"]["allow"]
        .as_array()
        .unwrap_or_else(|| panic!("{permission} is not in the ACL manifest"));
    let ipc_plugin = plugin.strip_prefix("core:").unwrap_or(plugin);
    for command in commands {
        granted.insert(format!("plugin:{ipc_plugin}|{}", command.as_str().unwrap()));
    }
}

#[test]
fn e2e_mock_grants_what_the_capability_grants() {
    let manifest = read("gen/schemas/acl-manifests.json");
    let capability = read("capabilities/default.json");
    let mut granted = BTreeSet::new();
    for permission in capability["permissions"].as_array().unwrap() {
        let id = permission
            .as_str()
            .or_else(|| permission["identifier"].as_str())
            .unwrap();
        grant(&manifest, id, &mut granted);
    }

    const FIXTURE: &str = "../e2e/fixtures/granted-commands.json";
    if std::env::var_os("UPDATE_E2E_PERMISSIONS").is_some() {
        let json = serde_json::to_string_pretty(&granted).unwrap();
        std::fs::write(file(FIXTURE), json + "\n").unwrap();
    }
    let fixture: BTreeSet<String> = serde_json::from_value(read(FIXTURE)).unwrap();
    assert_eq!(
        fixture, granted,
        "{FIXTURE} is stale: rerun with UPDATE_E2E_PERMISSIONS=1"
    );
}
