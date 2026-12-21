
import mongoose from "mongoose";
const accountschema= new mongoose.Schema({
    user: {type: mongoose.Schema.Types.ObjectId, ref: "User", required: true},
    platform: {type: String, enum:["facebook", "twitter", "instagram", "linkedin","facebook_page", "linkedin_page", "instagram_business"], required: true},
    handle:{type: String, required: true},
    zernioAccountId:{type: String, required: true, unique: true},
    status:{type: String, enum:["connected", "disconnected"], default:"connected"},
    avatarUrl:{type: String},
}, {timestamps:true});
export const Account = mongoose.models.Account || mongoose.model("Account", accountschema);