import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
    email:{type:String, required:true, unique:true},
    name:{type:String, required:true},
    password:{type:String, required:true},
    zernioProfileId:{type:String},

}, {timestamps:true});
export const User = mongoose.models.User || mongoose.model("User", userSchema);