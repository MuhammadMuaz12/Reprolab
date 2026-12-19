import os
import tempfile

os.environ["REPROLAB_DATA_DIR"] = tempfile.mkdtemp(prefix="reprolab-test-")
os.environ["REPROLAB_MAX_UPLOAD_MB"] = "2"
