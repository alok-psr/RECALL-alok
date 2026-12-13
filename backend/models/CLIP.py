from functools import lru_cache

from PIL import Image

MODEL_ID = "openai/clip-vit-base-patch32"


@lru_cache(maxsize=1)
def load_model():
    from transformers import CLIPModel, CLIPProcessor
    return CLIPModel.from_pretrained(MODEL_ID).eval(), CLIPProcessor.from_pretrained(MODEL_ID)


def normalized(features):
    vector = features if hasattr(features, "norm") else features.pooler_output
    return (vector / vector.norm(dim=-1, keepdim=True).clamp_min(1e-12))[0].tolist()


def image_embedding(image_path):
    import torch
    model, processor = load_model()
    with Image.open(image_path) as image, torch.inference_mode():
        data = processor(images=image.convert("RGB"), return_tensors="pt")
        return normalized(model.get_image_features(pixel_values=data["pixel_values"]))


def text_embedding(query):
    import torch
    model, processor = load_model()
    with torch.inference_mode():
        data = processor(text=[f"a photo of {query}"], return_tensors="pt", truncation=True)
        return normalized(model.get_text_features(**data))
