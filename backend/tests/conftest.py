from app.config import Settings

# Keep tests hermetic: never load hosted credentials from backend/.env. Integration tests take their
# disposable database URLs explicitly from VOXORA_TEST_* variables.
Settings.model_config["env_file"] = None
